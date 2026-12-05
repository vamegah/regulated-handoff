import assert from 'node:assert/strict';
import test from 'node:test';

import { reviseExpertHandoverImpl } from '../../src/index.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';

const timestamp = '2026-12-04T12:00:00.000Z';
const oldSections = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Original ${section} statement.`])
);
const revisedSections = {
  ...oldSections,
  mitigation: 'Updated mitigation with new operating limits.',
};

function makeRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    status: 'draft',
    version: 1,
    capturedAt: '2026-11-01T00:00:00.000Z',
    capturedBy: 'expert-1',
    source: 'rovo-expert-interview',
    sections: oldSections,
    reviewStatus: 'reviewed',
    verificationStatus: 'evidence-partially-verified',
    reviews: [{ reviewer: 'reviewer-1', decision: 'reviewed' }],
    audit: [{ event: 'EXPERT_HANDOVER_CAPTURED' }],
    revisionHistory: [],
    ...overrides,
  };
}

function response(body, { ok = true, status = 200 } = {}) {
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
  writeMode = 'success',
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
      log(...args) { logs.push(args); },
      warn(...args) { logs.push(args); },
      error(...args) { logs.push(args); },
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
        return response({
          permissions: {
            ADMINISTER_PROJECTS: { havePermission: canAdminister },
          },
        });
      }

      const updated = JSON.parse(options.body);
      if (writeMode === 'success' || writeMode === 'ambiguous-success') {
        currentRecord = updated;
      }
      return response({}, {
        ok: writeMode === 'success',
        status: writeMode === 'success' ? 200 : 503,
      });
    },
  };

  return {
    dependencies,
    calls,
    logs,
    getRecord: () => structuredClone(currentRecord),
  };
}

function revisionPayload(overrides = {}) {
  return {
    issueKey: 'REG-42',
    expectedVersion: 1,
    revisionReason: 'Updated mitigation after review feedback.',
    ...revisedSections,
    revisionConfirmation: 'I confirm the five revised sections are accurate.',
    ...overrides,
  };
}

test('revision action creates a version, preserves the prior snapshot, and resets review state', async () => {
  const original = makeRecord();
  const harness = createHarness({ record: original });
  const result = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );
  const saved = harness.getRecord();

  assert.equal(result.success, true);
  assert.equal(result.previousVersion, 1);
  assert.equal(result.version, 2);
  assert.deepEqual(result.changedSections, ['mitigation']);
  assert.equal(saved.reviewStatus, 'pending-human-review');
  assert.equal(saved.verificationStatus, 'unverified');
  assert.equal(saved.lastReview, null);
  assert.equal(saved.capturedBy, original.capturedBy);
  assert.deepEqual(saved.revisionHistory[0].sections, oldSections);
  assert.deepEqual(saved.reviews, original.reviews);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
});

test('revision action permits a project administrator and denies an ordinary user', async () => {
  const admin = createHarness({ canAdminister: true });
  const adminResult = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'admin-1' },
    admin.dependencies
  );
  assert.equal(adminResult.success, true);
  assert.ok(admin.calls.some((call) => call.type === 'request' && call.path.includes('ADMINISTER_PROJECTS')));

  const ordinary = createHarness({ canAdminister: false });
  const ordinaryResult = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'user-1' },
    ordinary.dependencies
  );
  assert.equal(ordinaryResult.success, false);
  assert.match(ordinaryResult.message, /Revision denied/);
  assert.equal(ordinary.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
  assert.equal(ordinary.calls.some((call) => call.type === 'lock-delete'), true);
});

test('revision action rejects the pending-review state and unchanged sections', async () => {
  const pending = createHarness({ record: makeRecord({ reviewStatus: 'pending-human-review' }) });
  const pendingResult = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    pending.dependencies
  );
  assert.equal(pendingResult.success, false);
  assert.match(pendingResult.message, /must first receive a human review decision/);

  const unchanged = createHarness();
  const unchangedResult = await reviseExpertHandoverImpl(
    revisionPayload({ ...oldSections }),
    { accountId: 'expert-1' },
    unchanged.dependencies
  );
  assert.equal(unchangedResult.success, false);
  assert.match(unchangedResult.message, /No section changes/);
});

test('revision action returns alreadyApplied for an exact retry without writing again', async () => {
  const revisionReason = 'Updated mitigation after review feedback.';
  const record = makeRecord({
    version: 2,
    reviewStatus: 'pending-human-review',
    lastRevisedBy: 'expert-1',
    revision: {
      previousVersion: 1,
      revisedBy: 'expert-1',
      reason: revisionReason,
      operationId: 'prior-operation',
    },
  });
  const harness = createHarness({ record });
  const result = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.alreadyApplied, true);
  assert.equal(result.version, 2);
  assert.equal(harness.calls.some((call) => call.type === 'request' && call.options?.method === 'PUT'), false);
});

test('revision action rejects stale versions and records outside the reviewable state', async () => {
  const stale = createHarness();
  const staleResult = await reviseExpertHandoverImpl(
    revisionPayload({ expectedVersion: 4 }),
    { accountId: 'expert-1' },
    stale.dependencies
  );
  assert.equal(staleResult.success, false);
  assert.match(staleResult.message, /Version conflict/);

  const changesRequested = createHarness({
    record: makeRecord({ reviewStatus: 'changes-requested' }),
  });
  const changed = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    changesRequested.dependencies
  );
  assert.equal(changed.success, true);
  assert.equal(changesRequested.getRecord().reviewStatus, 'pending-human-review');
});

test('revision action handles lock contention, ambiguous writes, and cleanup failure', async () => {
  const contention = createHarness({ lockError: new Error('mutation lock exists') });
  const inProgress = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    contention.dependencies
  );
  assert.equal(inProgress.inProgress, true);
  assert.equal(contention.calls.some((call) => call.type === 'lock-delete'), false);

  const ambiguous = createHarness({ writeMode: 'ambiguous-success' });
  const recovered = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    ambiguous.dependencies
  );
  assert.equal(recovered.success, true);
  assert.equal(recovered.version, 2);

  const cleanup = createHarness({ deleteError: new Error('delete failed') });
  const saved = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    cleanup.dependencies
  );
  assert.equal(saved.success, true);
  assert.ok(cleanup.logs.some((entry) => String(entry[0]).includes('release')));
});

test('revision action retains its lock when a failed write cannot be verified', async () => {
  const harness = createHarness({ writeMode: 'failure' });
  const result = await reviseExpertHandoverImpl(
    revisionPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /could not be verified/);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
});
