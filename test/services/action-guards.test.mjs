import assert from 'node:assert/strict';
import test from 'node:test';

import {
  captureExpertHandoverImpl,
  reviewExpertHandoverImpl,
  reviseExpertHandoverImpl,
  synchronizeHandoverToConfluenceImpl,
} from '../../src/index.js';

// Every mutating action checks its input before it takes a lock or writes.
// If one of those checks were lost, a malformed request from the agent could
// write a bad record. These tests send each malformed request and fail if the
// action locks, writes to Jira, or touches the Confluence page.

const RECORD_KEY = 'regulated-handoff-context.record.v1';
const quietLogger = { error() {}, warn() {}, log() {} };
const expert = { principal: { accountId: 'expert-1' } };
const reviewer = { principal: { accountId: 'reviewer-2' } };

const sections = {
  decisionRationale: 'Chosen after bench testing.',
  failureRisk: 'The sensor may drift under heat.',
  mitigation: 'Recalibrate at each service.',
  verificationEvidence: 'See TEST-42.',
  outstandingKnowledge: 'Recheck before changing the housing.',
};

function routeBuilder(strings, ...values) {
  return strings.reduce(
    (result, part, index) => result + part + (values[index] ?? ''),
    ''
  );
}

function response(status, body = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
    async text() { return 'synthetic'; },
  };
}

function makeRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    issueKey: 'REG-1',
    version: 2,
    status: 'draft',
    capturedBy: 'expert-1',
    reviewStatus: 'pending-human-review',
    verificationStatus: 'unverified',
    sections,
    audit: [],
    ...overrides,
  };
}

// Records every side effect. Reads are allowed; locks and writes are listed.
function harness({ record = null, permissionStatus = 200, canAdminister = true, page = null } = {}) {
  const effects = [];

  const dependencies = {
    logger: quietLogger,
    clock: () => new Date('2026-12-06T00:00:00.000Z'),
    routeBuilder,
    storage: {
      async set(key) { effects.push(`lock ${key}`); },
      async delete(key) { effects.push(`unlock ${key}`); },
      async get() { return undefined; },
    },
    readProperty: async (_issueKey, propertyKey) => (propertyKey === RECORD_KEY ? record : null),
    requestJira: async (path, options = {}) => {
      if (String(path).includes('/mypermissions')) {
        return response(permissionStatus, {
          permissions: { ADMINISTER_PROJECTS: { havePermission: canAdminister } },
        });
      }
      effects.push(`jira ${options.method ?? 'GET'} ${path}`);
      return response(200, {});
    },
    requestConfluence: async (path, options = {}) => {
      effects.push(`confluence ${options.method ?? 'GET'} ${path}`);
      return response(200, {});
    },
    checkProjectAdminPermission: async () => canAdminister,
    getPage: async () => page,
    updatePage: async () => {
      effects.push('confluence update');
      throw new Error('The page must not be updated in this test.');
    },
    recordStage: async () => {},
  };

  return {
    dependencies,
    effects,
    writes: () => effects.filter((effect) => !effect.startsWith('unlock ') && !effect.startsWith('lock ')),
    locks: () => effects.filter((effect) => effect.startsWith('lock ')),
  };
}

const actions = {
  capture: {
    run: captureExpertHandoverImpl,
    context: expert,
    valid: { issueKey: 'REG-1', ...sections, confirmationSummary: 'The expert confirmed all five sections.' },
    cases: [
      ['no user', { context: {} }, /Unable to identify the invoking Atlassian user/],
      ['no confirmation summary', { payload: { confirmationSummary: '   ' } }, /summary of the expert-confirmed responses is required/],
      ['confirmation summary over 2,000 characters', { payload: { confirmationSummary: 'x'.repeat(2001) } }, /exceeds the 2,000 character limit/],
      ['a blank section', { payload: { mitigation: '   ' } }, /mitigation/i],
    ],
  },
  review: {
    run: reviewExpertHandoverImpl,
    context: reviewer,
    valid: { issueKey: 'REG-1', expectedVersion: 2, decision: 'reviewed', reviewComments: 'Checked every section.' },
    cases: [
      ['no user', { context: {} }, /Unable to identify the invoking Atlassian reviewer/],
      ['version zero', { payload: { expectedVersion: 0 } }, /valid expected record version/],
      ['version not a number', { payload: { expectedVersion: 'two' } }, /valid expected record version/],
      ['unknown decision', { payload: { decision: 'approved' } }, /must be reviewed or changes-requested/],
      ['no comments', { payload: { reviewComments: '  ' } }, /Review comments are required/],
      ['comments over 4,000 characters', { payload: { reviewComments: 'x'.repeat(4001) } }, /exceed the 4,000 character limit/],
      ['permission check unavailable', { harness: { permissionStatus: 503 } }, /Unable to verify reviewer project permissions\. HTTP 503/],
    ],
  },
  revise: {
    run: reviseExpertHandoverImpl,
    context: expert,
    valid: {
      issueKey: 'REG-1',
      expectedVersion: 2,
      revisionReason: 'Updated the evidence reference.',
      ...sections,
      revisionConfirmation: 'The expert confirmed the five revised sections.',
    },
    cases: [
      ['no user', { context: {} }, /Unable to identify the invoking Atlassian user/],
      ['version zero', { payload: { expectedVersion: 0 } }, /valid expected record version/],
      ['reason under 10 characters', { payload: { revisionReason: 'typo' } }, /at least 10 characters/],
      ['reason over 2,000 characters', { payload: { revisionReason: 'x'.repeat(2001) } }, /reason exceeds the 2,000 character limit/],
      ['confirmation under 10 characters', { payload: { revisionConfirmation: 'ok' } }, /Explicit confirmation of the five resulting sections/],
      ['confirmation over 2,000 characters', { payload: { revisionConfirmation: 'x'.repeat(2001) } }, /confirmation exceeds the 2,000 character limit/],
    ],
  },
  sync: {
    run: synchronizeHandoverToConfluenceImpl,
    context: expert,
    valid: {
      issueKey: 'REG-1',
      expectedRecordVersion: 2,
      expectedConfluenceVersion: 3,
      confirmation: 'The user confirmed the displayed changes may replace the draft.',
    },
    cases: [
      ['no user', { context: {} }, /Unable to identify the invoking Atlassian user/],
      ['Jira version zero', { payload: { expectedRecordVersion: 0 } }, /valid expected Jira record version/],
      ['Confluence version missing', { payload: { expectedConfluenceVersion: undefined } }, /valid expected Confluence page version/],
      ['confirmation under 20 characters', { payload: { confirmation: 'yes, go ahead' } }, /Explicit human confirmation/],
    ],
  },
};

for (const [name, action] of Object.entries(actions)) {
  test(`${name}: malformed requests are rejected before any lock or write`, async (t) => {
    for (const [label, change, message] of action.cases) {
      await t.test(label, async () => {
        const h = harness({ record: makeRecord(), ...(change.harness ?? {}) });
        const result = await action.run(
          { ...action.valid, ...(change.payload ?? {}) },
          change.context ?? action.context,
          h.dependencies
        );

        assert.equal(result.success, false, JSON.stringify(result));
        assert.match(String(result.message), message);
        assert.deepEqual(h.locks(), [], 'no lock may be taken');
        assert.deepEqual(h.writes(), [], 'nothing may be written');
      });
    }
  });
}

test('review: a draft cannot be reviewed, and the lock is released', async () => {
  const h = harness({ record: makeRecord({ recordType: 'expert-handover-draft' }) });
  const result = await reviewExpertHandoverImpl(actions.review.valid, reviewer, h.dependencies);

  assert.equal(result.success, false);
  assert.match(result.message, /Draft records cannot be reviewed/);
  assert.deepEqual(h.writes(), []);
  assert.equal(h.effects.at(-1), 'unlock expert-handover-record:REG-1');
});

test('review: a second review of a decided record changes nothing', async (t) => {
  for (const [reviewStatus, flag] of [['reviewed', 'alreadyReviewed'], ['changes-requested', 'changesAlreadyRequested']]) {
    await t.test(reviewStatus, async () => {
      const h = harness({ record: makeRecord({ reviewStatus }) });
      const result = await reviewExpertHandoverImpl(actions.review.valid, reviewer, h.dependencies);

      assert.equal(result.success, false);
      assert.equal(result[flag], true);
      assert.equal(result.version, 2);
      assert.deepEqual(h.writes(), [], 'the record must not be rewritten');
      assert.equal(h.effects.at(-1), 'unlock expert-handover-record:REG-1');
    });
  }
});

test('revise: a draft cannot use the revision workflow', async () => {
  const h = harness({ record: makeRecord({ recordType: 'expert-handover-draft', reviewStatus: 'reviewed' }) });
  const result = await reviseExpertHandoverImpl(actions.revise.valid, expert, h.dependencies);

  assert.equal(result.success, false);
  assert.match(result.message, /Draft records cannot use the revision workflow/);
  assert.deepEqual(h.writes(), []);
});

test('sync: without a linked page it refuses instead of creating one', async () => {
  const h = harness({ record: makeRecord() });
  const result = await synchronizeHandoverToConfluenceImpl(actions.sync.valid, expert, h.dependencies);

  assert.equal(result.success, false);
  assert.match(result.message, /cannot create a replacement page/);
  assert.deepEqual(h.writes(), []);
});

test('sync: a page with a different ID from the linked page is never updated', async () => {
  const h = harness({
    record: makeRecord({ confluence: { pageId: '91001', regulationTags: [] } }),
    page: { id: '99999', status: 'draft', title: 'Other page', spaceId: '1', version: { number: 3 } },
  });
  const result = await synchronizeHandoverToConfluenceImpl(actions.sync.valid, expert, h.dependencies);

  assert.equal(result.success, false);
  assert.match(result.message, /does not match the linked Confluence page/);
  assert.deepEqual(h.writes(), [], 'neither Jira nor Confluence may be written');
});
