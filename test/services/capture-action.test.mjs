import assert from 'node:assert/strict';
import test from 'node:test';

import { captureExpertHandoverImpl } from '../../src/index.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';

const timestamp = '2026-12-04T12:00:00.000Z';
const sections = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Confirmed ${section}.`])
);
const RECORD_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_KEY = 'regulated-handoff-context.capture.v1';

function routeBuilder(strings, ...values) {
  return strings.reduce(
    (result, part, index) => result + part + (values[index] ?? ''),
    ''
  );
}

function response({ ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async text() { return ''; },
    async json() { return {}; },
  };
}

function createHarness({
  record = null,
  captureRequest = null,
  lockError = null,
  mainWriteMode = 'success',
  captureWriteOk = true,
  recordReadOverrides = {},
  deleteError = null,
} = {}) {
  let currentRecord = structuredClone(record);
  let currentCaptureRequest = structuredClone(captureRequest);
  let recordReadCount = 0;
  const calls = [];
  const logs = [];
  const storedLocks = new Map();

  const dependencies = {
    routeBuilder,
    clock: () => new Date(timestamp),
    logger: {
      log(...args) { logs.push(args); },
      warn(...args) { logs.push(args); },
      error(...args) { logs.push(args); },
    },
    async readProperty(issueKey, propertyKey) {
      calls.push({ type: 'read', issueKey, propertyKey });
      if (propertyKey === CAPTURE_KEY) {
        return structuredClone(currentCaptureRequest);
      }

      recordReadCount += 1;
      if (recordReadOverrides[recordReadCount] !== undefined) {
        return structuredClone(recordReadOverrides[recordReadCount]);
      }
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
      const submitted = JSON.parse(options.body);

      if (path.endsWith(CAPTURE_KEY)) {
        if (captureWriteOk) currentCaptureRequest = submitted;
        return response({ ok: captureWriteOk, status: captureWriteOk ? 200 : 403 });
      }

      if (mainWriteMode === 'success' || mainWriteMode === 'ambiguous-success') {
        currentRecord = submitted;
      }

      return response({
        ok: mainWriteMode === 'success',
        status: mainWriteMode === 'success' ? 200 : 503,
      });
    },
  };

  return {
    dependencies,
    calls,
    logs,
    getRecord: () => structuredClone(currentRecord),
    getCaptureRequest: () => structuredClone(currentCaptureRequest),
  };
}

function capturePayload(overrides = {}) {
  return {
    issueKey: 'REG-42',
    ...sections,
    confirmationSummary: 'The expert confirmed all five sections.',
    ...overrides,
  };
}

const actor = { accountId: 'expert-1' };

test('capture action creates a first expert record and releases its claim', async () => {
  const harness = createHarness();
  const result = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    harness.dependencies
  );
  const record = harness.getRecord();

  assert.equal(result.success, true);
  assert.equal(result.version, 1);
  assert.equal(result.promotedFromDraft, false);
  assert.equal(record.recordType, 'expert-handover');
  assert.equal(record.reviewStatus, 'pending-human-review');
  assert.equal(record.verificationStatus, 'unverified');
  assert.deepEqual(record.sections, sections);
  assert.equal(record.confirmation.confirmedBy, 'expert-1');
  assert.ok(harness.calls.some((call) => call.type === 'lock-delete'));
});

test('capture action promotes the confirmed draft and marks a pending request captured', async () => {
  const draft = {
    recordType: 'expert-handover-draft',
    version: 2,
    capturedAt: '2026-12-03T12:00:00.000Z',
    capturedBy: 'expert-1',
    sections: { decisionRationale: 'Initial draft rationale.' },
    audit: [{ event: 'DRAFT_CREATED' }],
  };
  const request = {
    recordType: 'expert-handover-capture-request',
    status: 'pending',
    audit: [{ event: 'CAPTURE_REQUEST_CREATED' }],
  };
  const harness = createHarness({ record: draft, captureRequest: request });
  const result = await captureExpertHandoverImpl(
    capturePayload({ expectedDraftCapturedAt: draft.capturedAt }),
    actor,
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.promotedFromDraft, true);
  assert.equal(result.captureRequestUpdated, true);
  assert.equal(harness.getRecord().version, 3);
  assert.deepEqual(harness.getRecord().sourceDraft.sections, draft.sections);
  assert.equal(harness.getRecord().audit[0].event, 'DRAFT_CREATED');
  assert.equal(harness.getCaptureRequest().status, 'captured');
  assert.equal(harness.getCaptureRequest().recordVersion, 3);
});

test('capture action protects an existing expert record and requires the observed draft timestamp', async () => {
  const completed = createHarness({
    record: { recordType: 'expert-handover', version: 4, capturedAt: timestamp },
  });
  const alreadyExists = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    completed.dependencies
  );
  assert.equal(alreadyExists.alreadyExists, true);
  assert.equal(completed.calls.some((call) => call.type === 'lock-set'), false);

  const draft = { recordType: 'expert-handover-draft', capturedAt: 'draft-time' };
  const missingTimestamp = createHarness({ record: draft });
  const rejected = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    missingTimestamp.dependencies
  );
  assert.equal(rejected.success, false);
  assert.match(rejected.message, /provide it as expectedDraftCapturedAt/);
  assert.equal(missingTimestamp.calls.some((call) => call.type === 'lock-set'), false);
});

test('capture action rejects a draft that changes after the lock is acquired', async () => {
  const initial = { recordType: 'expert-handover-draft', capturedAt: 'draft-v1' };
  const changed = { ...initial, capturedAt: 'draft-v2' };
  const harness = createHarness({
    record: initial,
    recordReadOverrides: { 2: changed },
  });
  const result = await captureExpertHandoverImpl(
    capturePayload({ expectedDraftCapturedAt: 'draft-v1' }),
    actor,
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /draft changed during capture/);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
  assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
});

test('capture action does not overwrite when another invocation holds the claim', async () => {
  const harness = createHarness({ lockError: new Error('claim already exists') });
  const result = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.equal(result.inProgress, true);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
  assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
});

test('capture action recognizes completion by a concurrent invocation', async () => {
  const completedRecord = {
    recordType: 'expert-handover',
    version: 1,
    capturedAt: timestamp,
  };
  const harness = createHarness({
    lockError: new Error('claim already exists'),
    recordReadOverrides: { 2: completedRecord },
  });
  const result = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.alreadyCaptured, true);
  assert.equal(result.version, 1);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
  assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
});

test('capture action recognizes an ambiguous Jira response when the write actually succeeded', async () => {
  const harness = createHarness({ mainWriteMode: 'ambiguous-success' });
  const result = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.version, 1);
  assert.equal(harness.getRecord().promotion.operationId, 'REG-42:initial-capture:expert-1');
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
});

test('capture action retains its claim when an unsuccessful Jira write cannot be verified', async () => {
  const harness = createHarness({ mainWriteMode: 'failure' });
  const result = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /HTTP 503/);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
});

test('capture request update failure does not invalidate the authoritative expert record', async () => {
  const harness = createHarness({
    captureRequest: { status: 'pending', audit: [] },
    captureWriteOk: false,
  });
  const result = await captureExpertHandoverImpl(
    capturePayload(),
    actor,
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.captureRequestUpdated, false);
  assert.equal(harness.getRecord().recordType, 'expert-handover');
  assert.equal(harness.getCaptureRequest().status, 'pending');
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
});
