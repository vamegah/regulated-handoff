import assert from 'node:assert/strict';
import test from 'node:test';

import { onIssueUpdated } from '../../src/triggers/issue-updated.js';

const HANDOVER_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_KEY = 'regulated-handoff-context.capture.v1';
const timestamp = '2026-12-04T12:00:00.000Z';

function routeBuilder(strings, ...values) {
  return strings.reduce(
    (result, part, index) => result + part + (values[index] ?? ''),
    ''
  );
}

function response(body = null, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() { return body; },
    async text() { return 'synthetic Jira error'; },
  };
}

function createHarness({
  properties = {},
  claimError = null,
  writeStatus = 204,
  readStatus = null,
  onClaim = null,
  deleteError = null,
} = {}) {
  const currentProperties = new Map(Object.entries(properties));
  const stored = new Map();
  const jiraCalls = [];
  const storageCalls = [];
  const operationalEvents = [];
  const logs = [];

  const dependencies = {
    routeBuilder,
    clock: () => new Date(timestamp),
    idFactory: () => 'operation-1',
    logger: {
      log(...args) { logs.push(['log', ...args]); },
      warn(...args) { logs.push(['warn', ...args]); },
      error(...args) { logs.push(['error', ...args]); },
    },
    recordOperationalEvent: async (event) => {
      operationalEvents.push(event);
      return { recorded: true };
    },
    storage: {
      async set(key, value, options) {
        storageCalls.push({ type: 'set', key, value, options });
        if (claimError) throw claimError;
        if (stored.has(key)) throw new Error('claim already exists');
        stored.set(key, value);
        onClaim?.(currentProperties);
      },
      async delete(key) {
        storageCalls.push({ type: 'delete', key });
        if (deleteError) throw deleteError;
        stored.delete(key);
      },
    },
    async requestJira(path, options = {}) {
      jiraCalls.push({ path, options });
      const propertyKey = path.split('/').at(-1);

      if (options.method === 'PUT') {
        if (writeStatus >= 200 && writeStatus < 300) {
          currentProperties.set(propertyKey, JSON.parse(options.body));
        }
        return response(null, {
          ok: writeStatus >= 200 && writeStatus < 300,
          status: writeStatus,
        });
      }

      if (readStatus && readStatus !== 404) {
        return response(null, { ok: false, status: readStatus });
      }

      if (!currentProperties.has(propertyKey)) {
        return response(null, { ok: false, status: 404 });
      }

      return response({ value: currentProperties.get(propertyKey) });
    },
  };

  return {
    dependencies,
    jiraCalls,
    storageCalls,
    operationalEvents,
    logs,
    getProperty: (key) => currentProperties.get(key) ?? null,
    hasLock: (key) => stored.has(key),
  };
}

function handoverEvent(overrides = {}) {
  return {
    issue: { key: 'REG-42', id: '4200' },
    atlassianId: 'expert-1',
    changelog: {
      items: [{ field: 'status', fromString: 'In Progress', toString: 'Handover' }],
    },
    ...overrides,
  };
}

test('issue trigger ignores missing identity and non-Handover updates before side effects', async () => {
  const harness = createHarness();

  const missing = await onIssueUpdated({ issue: { key: 'REG-42' } }, harness.dependencies);
  const unrelated = await onIssueUpdated(handoverEvent({
    changelog: { items: [{ field: 'summary', toString: 'Updated' }] },
  }), harness.dependencies);

  assert.equal(missing.ignored, true);
  assert.equal(unrelated.ignored, true);
  assert.equal(harness.jiraCalls.length, 0);
  assert.equal(harness.storageCalls.length, 0);
  assert.equal(harness.operationalEvents.length, 0);
});

test('issue trigger creates one pending request and releases its claim', async () => {
  const harness = createHarness();
  const result = await onIssueUpdated(handoverEvent(), harness.dependencies);
  const request = harness.getProperty(CAPTURE_KEY);

  assert.equal(result.success, true);
  assert.equal(result.captureStatus, 'pending');
  assert.equal(request.recordType, 'expert-handover-capture-request');
  assert.equal(request.issueKey, 'REG-42');
  assert.equal(request.targetStatus, 'Handover');
  assert.equal(request.requestedBy, 'expert-1');
  assert.equal(request.requestedAt, timestamp);
  assert.equal(request.status, 'pending');
  assert.equal(request.audit[0].event, 'CAPTURE_REQUEST_CREATED');
  assert.equal(harness.getProperty(HANDOVER_KEY), null);
  assert.equal(harness.jiraCalls.filter((call) => call.options.method === 'PUT').length, 1);
  assert.equal(harness.storageCalls.at(-1).type, 'delete');
  assert.equal(harness.hasLock('handover-capture:4200'), false);
  assert.deepEqual(
    harness.operationalEvents.map((event) => event.eventType),
    ['operation-started', 'operation-succeeded']
  );
  assert.equal(
    harness.operationalEvents.some((event) => JSON.stringify(event).includes('Confirmed')),
    false
  );
});

test('duplicate transition delivery preserves the existing request', async () => {
  const harness = createHarness();
  const first = await onIssueUpdated(handoverEvent(), harness.dependencies);
  const originalRequest = harness.getProperty(CAPTURE_KEY);
  const second = await onIssueUpdated(handoverEvent(), harness.dependencies);

  assert.equal(first.success, true);
  assert.equal(second.ignored, true);
  assert.match(second.reason, /Existing capture request/);
  assert.deepEqual(harness.getProperty(CAPTURE_KEY), originalRequest);
  assert.equal(harness.jiraCalls.filter((call) => call.options.method === 'PUT').length, 1);
  assert.equal(harness.storageCalls.filter((call) => call.type === 'set').length, 1);
});

test('issue trigger protects existing expert records and drafts', async (t) => {
  for (const recordType of ['expert-handover', 'expert-handover-draft']) {
    await t.test(recordType, async () => {
      const harness = createHarness({
        properties: { [HANDOVER_KEY]: { recordType, version: 2 } },
      });

      const result = await onIssueUpdated(handoverEvent(), harness.dependencies);

      assert.equal(result.ignored, true);
      assert.match(result.reason, /Existing handover record/);
      assert.equal(harness.getProperty(CAPTURE_KEY), null);
      assert.equal(harness.storageCalls.some((call) => call.type === 'set'), false);
      assert.equal(harness.jiraCalls.some((call) => call.options.method === 'PUT'), false);
    });
  }
});

test('claim contention rechecks Jira and does not create another request or release another claim', async () => {
  const harness = createHarness({ claimError: new Error('claim already held') });

  const result = await onIssueUpdated(handoverEvent(), harness.dependencies);

  assert.equal(result.ignored, true);
  assert.match(result.reason, /Another event invocation/);
  assert.equal(harness.jiraCalls.some((call) => call.options.method === 'PUT'), false);
  assert.equal(harness.storageCalls.some((call) => call.type === 'delete'), false);
  assert.equal(harness.operationalEvents.at(-1).eventType, 'operation-blocked');
});

test('a concurrent capture request created after claim acquisition is preserved', async () => {
  const requestFromAnotherInvocation = {
    recordType: 'expert-handover-capture-request',
    status: 'pending',
    issueKey: 'REG-42',
  };
  const harness = createHarness({
    onClaim(properties) {
      properties.set(CAPTURE_KEY, requestFromAnotherInvocation);
    },
  });

  const result = await onIssueUpdated(handoverEvent(), harness.dependencies);

  assert.equal(result.ignored, true);
  assert.match(result.reason, /Capture request created during event processing/);
  assert.equal(harness.getProperty(CAPTURE_KEY), requestFromAnotherInvocation);
  assert.equal(harness.jiraCalls.some((call) => call.options.method === 'PUT'), false);
  assert.equal(harness.hasLock('handover-capture:4200'), false);
});

test('Jira property write failure records only failure metadata and releases the claim', async () => {
  const harness = createHarness({ writeStatus: 503 });

  await assert.rejects(
    () => onIssueUpdated(handoverEvent(), harness.dependencies),
    /Unable to create capture request\. HTTP 503/
  );

  const failure = harness.operationalEvents.at(-1);
  assert.equal(failure.eventType, 'operation-failed');
  assert.equal(failure.details.httpStatus, 503);
  assert.equal(failure.details.retryable, true);
  assert.equal(failure.details.reconciliationRequired, true);
  assert.equal(harness.getProperty(CAPTURE_KEY), null);
  assert.equal(harness.hasLock('handover-capture:4200'), false);
  assert.equal(JSON.stringify(failure).includes('synthetic Jira error'), false);
});

test('Jira read failure is not mistaken for a missing property', async () => {
  const harness = createHarness({ readStatus: 403 });

  await assert.rejects(
    () => onIssueUpdated(handoverEvent(), harness.dependencies),
    /Unable to read Jira property\. HTTP 403/
  );

  assert.equal(harness.storageCalls.some((call) => call.type === 'set'), false);
  assert.equal(harness.jiraCalls.some((call) => call.options.method === 'PUT'), false);
  assert.equal(harness.operationalEvents.at(-1).details.httpStatus, 403);
  assert.equal(harness.operationalEvents.at(-1).details.retryable, false);
});
