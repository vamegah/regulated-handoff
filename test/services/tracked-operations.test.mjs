import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyOperationalResult,
  executeTrackedOperation,
  getOperationalProjectContext,
} from '../../src/index.js';
import { getSyncOperationId } from '../../src/domain/confluence-sync.js';

function harness() {
  const events = [];
  const warnings = [];

  return {
    events,
    warnings,
    dependencies: {
      idFactory: () => 'operation-fixed',
      logger: { warn: (...args) => warnings.push(args) },
      recordOperationalEvent: async (event) => {
        events.push(event);
        return { recorded: true };
      },
    },
  };
}

test('result classification maps each outcome to one event type', () => {
  const cases = [
    [{ partialSuccess: true }, 'operation-partial', true],
    [{ alreadySynchronized: true }, 'operation-retried', false],
    [{ conflict: true }, 'operation-conflict', false],
    [{ success: false, message: 'Stale version for record.' }, 'operation-conflict', false],
    [{ inProgress: true }, 'operation-blocked', false],
    [{ alreadyExists: true }, 'operation-blocked', false],
    [{ alreadyReviewed: true }, 'operation-blocked', false],
    [{ changesAlreadyRequested: true }, 'operation-blocked', false],
    [{ success: true }, 'operation-succeeded', false],
    [{ success: false, message: 'Nope' }, 'operation-failed', false],
    [undefined, 'operation-failed', false],
  ];

  for (const [result, eventType, reconciliationRequired] of cases) {
    const classification = classifyOperationalResult(result);
    assert.equal(classification.eventType, eventType, JSON.stringify(result));
    assert.equal(classification.reconciliationRequired, reconciliationRequired);
  }
});

test('partial success wins over other flags and is retryable', () => {
  const classification = classifyOperationalResult({
    partialSuccess: true,
    success: true,
    inProgress: true,
  });

  assert.equal(classification.outcome, 'partial');
});

test('project context is read from the Jira context or payload and validated', () => {
  assert.deepEqual(getOperationalProjectContext({ issueKey: ' REG-7 ' }), {
    issueKey: 'REG-7',
    projectKey: 'REG',
  });
  assert.deepEqual(
    getOperationalProjectContext({
      issueKey: 'OTHER-1',
      context: { jira: { issueKey: 'MED_2-30' } },
    }),
    { issueKey: 'MED_2-30', projectKey: 'MED_2' }
  );

  for (const payload of [undefined, {}, { issueKey: 'reg-7' }, { issueKey: 'REG' }, { issueKey: 7 }]) {
    assert.equal(getOperationalProjectContext(payload), null);
  }
});

test('a tracked operation records start and outcome metadata without the message text', async () => {
  const { events, dependencies } = harness();
  const result = await executeTrackedOperation({
    payload: { issueKey: 'REG-7' },
    context: { accountId: 'expert-1' },
    operation: 'expert-capture',
    implementation: async () => ({
      success: true,
      version: 3,
      message: 'Secret expert statement about HTTP 503.',
    }),
  }, dependencies);

  assert.equal(result.success, true);
  assert.deepEqual(events.map((event) => event.eventType), [
    'operation-started',
    'operation-succeeded',
  ]);
  assert.equal(events[0].operationId, 'operation-fixed');
  assert.equal(events[1].recordVersion, 3);
  assert.equal(events[1].details.httpStatus, 503);
  assert.equal(JSON.stringify(events).includes('Secret expert statement'), false);
});

test('a thrown error is recorded as a failure and then rethrown', async () => {
  const { events, dependencies } = harness();
  const failure = new Error('Unable to read HTTP 502 for synthetic reason.');

  await assert.rejects(
    () => executeTrackedOperation({
      payload: { issueKey: 'REG-7' },
      context: { accountId: 'expert-1' },
      operation: 'expert-review',
      implementation: async () => { throw failure; },
    }, dependencies),
    (error) => error === failure
  );

  const last = events.at(-1);
  assert.equal(last.eventType, 'operation-failed');
  assert.equal(last.details.errorCode, 'UNCAUGHT_OPERATION_ERROR');
  assert.equal(last.details.httpStatus, 502);
  assert.equal(last.details.retryable, true);
  assert.equal(JSON.stringify(events).includes('synthetic reason'), false);
});

test('without an issue key the operation still runs and no events are written', async () => {
  const { events, warnings, dependencies } = harness();
  const calls = [];
  const result = await executeTrackedOperation({
    payload: {},
    context: { accountId: 'expert-1' },
    operation: 'expert-capture',
    implementation: async (payload, context) => {
      calls.push({ payload, context });
      return { success: false, message: 'Issue key required.' };
    },
  }, dependencies);

  assert.equal(result.success, false);
  assert.equal(calls.length, 1);
  assert.equal(events.length, 0);
  assert.equal(warnings.length, 1);
});

test('synchronization events reuse the deterministic sync operation ID', async () => {
  const { events, dependencies } = harness();

  await executeTrackedOperation({
    payload: { issueKey: 'REG-7', expectedRecordVersion: 4 },
    context: { accountId: 'expert-1' },
    operation: 'confluence-sync',
    implementation: async () => ({ success: true }),
  }, dependencies);

  const expectedId = getSyncOperationId('REG-7', 4, 'expert-1');
  assert.notEqual(expectedId, 'operation-fixed');
  assert.deepEqual(events.map((event) => event.operationId), [expectedId, expectedId]);
});

test('other operations and invalid sync versions use a fresh operation ID', async () => {
  const { events, dependencies } = harness();

  await executeTrackedOperation({
    payload: { issueKey: 'REG-7', expectedRecordVersion: 'abc' },
    context: { accountId: 'expert-1' },
    operation: 'confluence-sync',
    implementation: async () => ({ success: true }),
  }, dependencies);

  assert.equal(events[0].operationId, 'operation-fixed');
});
