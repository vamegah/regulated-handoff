import assert from 'node:assert/strict';
import test from 'node:test';

import { reviewExpertHandoverImpl } from '../../src/index.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';

const timestamp = '2026-12-04T12:00:00.000Z';
const sections = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Original ${section} statement.`])
);

function makeRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    version: 1,
    capturedBy: 'expert-1',
    sections,
    reviewStatus: 'pending-human-review',
    verificationStatus: 'unverified',
    reviews: [],
    audit: [],
    ...overrides,
  };
}

function makeResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() { return body; },
  };
}

function routeBuilder(strings, ...values) {
  return strings.reduce(
    (result, part, index) => result + part + (values[index] ?? ''),
    ''
  );
}

function createHarness({
  record = makeRecord(),
  canAdminister = true,
  lockError = null,
  updateResponse = makeResponse({}),
  deleteError = null,
} = {}) {
  let currentRecord = structuredClone(record);
  const calls = [];
  const logs = [];
  const storedLocks = new Map();

  const dependencies = {
    routeBuilder,
    clock: () => new Date(timestamp),
    logger: {
      error(...args) { logs.push(args); },
      warn(...args) { logs.push(args); },
    },
    async readProperty(issueKey, propertyKey) {
      calls.push({ type: 'read', issueKey, propertyKey });
      return structuredClone(currentRecord);
    },
    storage: {
      async set(key, value, options) {
        calls.push({ type: 'lock-set', key, value, options });
        if (lockError) throw lockError;
        if (storedLocks.has(key)) throw new Error('lock already exists');
        storedLocks.set(key, value);
      },
      async delete(key) {
        calls.push({ type: 'lock-delete', key });
        if (deleteError) throw deleteError;
        storedLocks.delete(key);
      },
    },
    async requestJira(path, options) {
      calls.push({ type: 'request', path, options });

      if (path.includes('/mypermissions')) {
        return makeResponse({
          permissions: {
            ADMINISTER_PROJECTS: { havePermission: canAdminister },
          },
        });
      }

      if (options?.method === 'PUT' && updateResponse.ok) {
        currentRecord = JSON.parse(options.body);
      }
      return updateResponse;
    },
  };

  return {
    dependencies,
    calls,
    logs,
    getRecord: () => structuredClone(currentRecord),
  };
}

function payload(overrides = {}) {
  return {
    issueKey: 'REG-42',
    expectedVersion: 1,
    decision: 'reviewed',
    reviewComments: 'Reviewed the five handover sections.',
    ...overrides,
  };
}

const reviewerContext = { accountId: 'reviewer-1' };

test('review action persists a new version and leaves expert sections unchanged', async () => {
  const initial = makeRecord();
  const harness = createHarness({ record: initial });
  const result = await reviewExpertHandoverImpl(
    payload(),
    reviewerContext,
    harness.dependencies
  );
  const saved = harness.getRecord();

  assert.equal(result.success, true);
  assert.equal(result.version, 2);
  assert.equal(result.reviewStatus, 'reviewed');
  assert.equal(result.verificationStatus, 'unverified');
  assert.equal(saved.version, 2);
  assert.equal(saved.capturedBy, 'expert-1');
  assert.deepEqual(saved.sections, initial.sections);
  assert.equal(saved.lastReview.reviewer, 'reviewer-1');
  assert.equal(saved.lastReview.reviewedVersion, 1);
  assert.equal(saved.audit[0].event, 'EXPERT_HANDOVER_REVIEWED');
  assert.ok(harness.calls.some((call) => call.type === 'lock-delete'));

  const permissionCall = harness.calls.find(
    (call) => call.type === 'request' && call.path.includes('/mypermissions')
  );
  assert.equal(
    permissionCall.path,
    '/rest/api/3/mypermissions?projectKey=REG&permissions=ADMINISTER_PROJECTS'
  );
});

test('review action marks evidence verified only when all five sections are supported', async () => {
  const harness = createHarness();
  const evidenceAssessments = HANDOVER_SECTIONS.map((section) => ({
    section,
    reference: `TEST-${section}`,
    title: `Evidence for ${section}`,
    assessment: 'supports',
    inspected: true,
    inspectionNotes: 'Inspected the recorded result and conditions.',
  }));
  const result = await reviewExpertHandoverImpl(
    payload({ evidenceAssessments: JSON.stringify(evidenceAssessments) }),
    reviewerContext,
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.verificationStatus, 'evidence-verified');
  assert.equal(result.evidenceAssessmentsCount, 5);
  assert.equal(harness.getRecord().lastReview.evidenceAssessments.length, 5);
});

test('review action requires a project administrator and does not lock when permission is denied', async () => {
  const harness = createHarness({ canAdminister: false });
  const result = await reviewExpertHandoverImpl(
    payload(),
    reviewerContext,
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /Administer Projects permission/);
  assert.equal(harness.calls.some((call) => call.type === 'lock-set'), false);
  assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
});

test('review action blocks the original expert and latest reviser, then releases the lock', async () => {
  for (const record of [
    makeRecord(),
    makeRecord({ lastRevisedBy: 'reviewer-1' }),
  ]) {
    const harness = createHarness({ record });
    const result = await reviewExpertHandoverImpl(
      payload(),
      { accountId: record.lastRevisedBy || record.capturedBy },
      harness.dependencies
    );

    assert.equal(result.success, false);
    assert.match(result.message, /Independent review required/);
    assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
    assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
  }
});

test('review action detects stale versions before writing', async () => {
  const harness = createHarness();
  const result = await reviewExpertHandoverImpl(
    payload({ expectedVersion: 2 }),
    reviewerContext,
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /Version conflict/);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
  assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
});

test('review action reports lock contention without deleting another operation lock', async () => {
  const harness = createHarness({ lockError: new Error('lock contention') });
  const result = await reviewExpertHandoverImpl(
    payload(),
    reviewerContext,
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /lock contention/);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
  assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
});

test('review action handles Jira write failure and lock cleanup failure safely', async () => {
  const failedWrite = createHarness({
    updateResponse: makeResponse({}, { ok: false, status: 403 }),
  });
  const failedResult = await reviewExpertHandoverImpl(
    payload(),
    reviewerContext,
    failedWrite.dependencies
  );

  assert.equal(failedResult.success, false);
  assert.match(failedResult.message, /HTTP 403/);
  assert.ok(failedWrite.calls.some((call) => call.type === 'lock-delete'));

  const cleanupFailure = createHarness({ deleteError: new Error('cleanup unavailable') });
  const successResult = await reviewExpertHandoverImpl(
    payload(),
    reviewerContext,
    cleanupFailure.dependencies
  );
  assert.equal(successResult.success, true);
  assert.ok(cleanupFailure.logs.some((entry) => String(entry[0]).includes('release')));
});
