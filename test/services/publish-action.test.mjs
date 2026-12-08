import assert from 'node:assert/strict';
import test from 'node:test';

import { publishHandoverToConfluenceImpl } from '../../src/index.js';

const timestamp = '2026-12-04T12:00:00.000Z';

function makeRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    issueKey: 'REG-42',
    version: 2,
    status: 'draft',
    capturedBy: 'expert-1',
    verificationStatus: 'unverified',
    sections: {
      decisionRationale: 'Selected after testing.',
      failureRisk: 'The assembly may overheat.',
      mitigation: 'Monitor temperature.',
      verificationEvidence: 'See TEST-42.',
      outstandingKnowledge: 'Check the assembly before operation.',
    },
    audit: [],
    ...overrides,
  };
}

function routeBuilder(strings, ...values) {
  return strings.reduce(
    (result, part, index) => result + part + (values[index] ?? ''),
    ''
  );
}

function response({ ok = true, status = 200 } = {}) {
  return { ok, status };
}

function createHarness({
  record = makeRecord(),
  page = {
    pageId: '123',
    title: 'Expert Handover - REG-42',
    status: 'draft',
    spaceId: '77',
    version: 1,
    webUrl: '/wiki/spaces/QMS/pages/123',
    regulationTags: ['ISO 14971'],
  },
  lockError = null,
  jiraWriteOk = true,
  latestRecordOverride = null,
  deleteError = null,
} = {}) {
  let currentRecord = structuredClone(record);
  const calls = [];
  const logs = [];
  const storedLocks = new Map();

  const dependencies = {
    routeBuilder,
    clock: () => new Date(timestamp),
    logger: { error(...args) { logs.push(args); } },
    async readProperty(issueKey, propertyKey) {
      calls.push({ type: 'read', issueKey, propertyKey });
      if (latestRecordOverride && calls.filter((call) => call.type === 'read').length === 2) {
        return structuredClone(latestRecordOverride);
      }
      return structuredClone(currentRecord);
    },
    async createDraft(input) {
      calls.push({ type: 'create-page', input });
      return structuredClone(page);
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
      calls.push({ type: 'jira-request', path, options });
      if (options?.method === 'PUT' && jiraWriteOk) {
        currentRecord = JSON.parse(options.body);
      }
      return response({ ok: jiraWriteOk, status: jiraWriteOk ? 200 : 503 });
    },
  };

  return { dependencies, calls, logs, getRecord: () => structuredClone(currentRecord) };
}

function publishPayload(overrides = {}) {
  return {
    issueKey: 'REG-42',
    spaceId: '77',
    regulationTags: 'ISO 14971',
    ...overrides,
  };
}

test('publish action creates a draft page and links it to the unchanged Jira record', async () => {
  const initial = makeRecord();
  const harness = createHarness({ record: initial });
  const result = await publishHandoverToConfluenceImpl(
    publishPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.confluencePageId, '123');
  assert.equal(result.confluenceStatus, 'draft');
  assert.equal(harness.calls.filter((call) => call.type === 'create-page').length, 1);
  const saved = harness.getRecord();
  assert.equal(saved.version, initial.version);
  assert.equal(saved.confluence.pageId, '123');
  assert.equal(saved.confluence.status, 'draft');
  assert.equal(saved.confluence.syncStatus, 'linked');
  assert.equal(saved.confluence.linkedBy, 'expert-1');
  assert.equal(saved.audit[0].event, 'CONFLUENCE_DRAFT_CREATED');
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
});

test('publish logs one success line with the issue key and page ID only', async () => {
  const lines = [];
  const harness = createHarness({ record: makeRecord() });
  harness.dependencies.logger = { error() {}, log: (...args) => lines.push(args) };

  await publishHandoverToConfluenceImpl(publishPayload(), { accountId: 'expert-1' }, harness.dependencies);

  assert.deepEqual(lines, [['Confluence draft created and linked:', 'REG-42', '123']]);
});

test('a logger that throws does not turn a completed publish into a failure', async () => {
  const harness = createHarness({ record: makeRecord() });
  harness.dependencies.logger = { error() {}, log() { throw new Error('log sink down'); } };

  const result = await publishHandoverToConfluenceImpl(publishPayload(), { accountId: 'expert-1' }, harness.dependencies);

  assert.equal(result.success, true);
});

test('publish action returns the existing page without creating a duplicate', async () => {
  const harness = createHarness({
    record: makeRecord({ confluence: { pageId: 'already-linked', webUrl: '/existing', syncStatus: 'synced' } }),
  });
  const result = await publishHandoverToConfluenceImpl(
    publishPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.alreadyPublished, true);
  assert.equal(result.confluencePageId, 'already-linked');
  assert.equal(harness.calls.some((call) => call.type === 'create-page'), false);
  assert.equal(harness.calls.some((call) => call.type === 'jira-request'), false);
});

test('publish action rejects missing identity, destination, or non-draft records before page creation', async () => {
  for (const [input, context, record, pattern] of [
    [publishPayload(), {}, makeRecord(), /identify the invoking/],
    [publishPayload({ spaceId: '' }), { accountId: 'expert-1' }, makeRecord(), /destination space/],
    [publishPayload(), { accountId: 'expert-1' }, makeRecord({ status: 'current' }), /Only a handover draft/],
  ]) {
    const harness = createHarness({ record });
    const result = await publishHandoverToConfluenceImpl(input, context, harness.dependencies);
    assert.equal(result.success, false);
    assert.match(result.message, pattern);
    assert.equal(harness.calls.some((call) => call.type === 'create-page'), false);
  }
});

test('publish action reports a Jira record race after page creation without linking stale data', async () => {
  const latest = makeRecord({ version: 3 });
  const harness = createHarness({ latestRecordOverride: latest });
  const result = await publishHandoverToConfluenceImpl(
    publishPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.equal(result.partialSuccess, true);
  assert.equal(result.confluencePageId, '123');
  assert.match(result.message, /record changed before the page could be linked/);
  assert.equal(harness.calls.filter((call) => call.type === 'create-page').length, 1);
  assert.equal(harness.calls.some((call) => call.type === 'jira-request'), false);
});

test('publish action reports partial success when Jira linking fails', async () => {
  const harness = createHarness({ jiraWriteOk: false });
  const result = await publishHandoverToConfluenceImpl(
    publishPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.equal(result.partialSuccess, true);
  assert.equal(result.confluencePageId, '123');
  assert.match(result.message, /linking it to Jira failed/);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
});

test('publish action reports lock contention and does not create a page', async () => {
  const harness = createHarness({ lockError: new Error('busy') });
  const result = await publishHandoverToConfluenceImpl(
    publishPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.equal(result.inProgress, true);
  assert.equal(harness.calls.some((call) => call.type === 'create-page'), false);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
});
