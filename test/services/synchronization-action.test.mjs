import assert from 'node:assert/strict';
import test from 'node:test';

import { synchronizeHandoverToConfluenceImpl } from '../../src/index.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';
import { renderHandoverPageBody } from '../../src/domain/confluence-content.js';
import { getSyncOperationId } from '../../src/domain/confluence-sync.js';

const timestamp = '2026-12-04T12:00:00.000Z';
const sections = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Current ${section} statement.`])
);
const confirmation = 'I reviewed the preview and confirm this draft update.';

function makeRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    issueKey: 'REG-42',
    version: 1,
    capturedBy: 'expert-1',
    capturedAt: '2026-12-01T12:00:00.000Z',
    status: 'draft',
    verificationStatus: 'unverified',
    sections,
    audit: [],
    confluence: {
      pageId: '123',
      webUrl: '/wiki/spaces/QMS/pages/123',
      regulationTags: ['ISO 14971'],
      syncStatus: 'revision-pending',
      lastSynchronizedRecordVersion: 0,
    },
    ...overrides,
  };
}

function makePage(record, overrides = {}) {
  return {
    id: '123',
    status: 'draft',
    title: 'Expert Handover - REG-42',
    spaceId: '77',
    version: { number: 4, message: 'Initial draft' },
    body: {
      storage: {
        value: renderHandoverPageBody(record, record.confluence.regulationTags)
          .replace('Current failureRisk statement.', 'Previous failureRisk statement.'),
      },
    },
    _links: { webui: '/wiki/spaces/QMS/pages/123' },
    ...overrides,
  };
}

function routeBuilder(strings, ...values) {
  return strings.reduce(
    (result, part, index) => result + part + (values[index] ?? ''),
    ''
  );
}

function response({ ok = true, status = 200, permission = true } = {}) {
  return {
    ok,
    status,
    async json() {
      return {
        permissions: {
          ADMINISTER_PROJECTS: { havePermission: permission },
        },
      };
    },
  };
}

function createHarness({
  record = makeRecord(),
  page = makePage(record),
  canAdminister = true,
  jiraWriteMode = 'success',
  lockError = null,
  deleteError = null,
  updateMode = 'success',
  verificationFailure = false,
  metadataReadbackFailure = false,
  stageStorageFailure = false,
} = {}) {
  let currentRecord = structuredClone(record);
  let currentPage = structuredClone(page);
  const calls = [];
  const stages = [];
  const logs = [];
  const storedLocks = new Map();
  let pageReadCount = 0;
  let recordReadCount = 0;

  const dependencies = {
    routeBuilder,
    clock: () => new Date(timestamp),
    logger: {
      error(...args) { logs.push(args); },
    },
    async readProperty(issueKey, propertyKey) {
      calls.push({ type: 'read', issueKey, propertyKey });
      recordReadCount += 1;
      if (metadataReadbackFailure && recordReadCount === 3) {
        return structuredClone(record);
      }
      return structuredClone(currentRecord);
    },
    async recordStage(event) {
      stages.push(event);
      if (stageStorageFailure) return { recorded: false };
    },
    async getPage(pageId) {
      calls.push({ type: 'get-page', pageId });
      pageReadCount += 1;
      const snapshot = structuredClone(currentPage);
      if (verificationFailure && pageReadCount >= 2) {
        snapshot.body.storage.value = `${snapshot.body.storage.value} external edit`;
      }
      return snapshot;
    },
    async updatePage({ page: observedPage, expectedVersion, body, versionMessage }) {
      calls.push({ type: 'update-page', expectedVersion, body, versionMessage });
      if (updateMode === 'rejected') {
        throw new Error('Confluence rejected the update. HTTP 403.');
      }
      currentPage = {
        ...observedPage,
        status: 'draft',
        body: { storage: { value: body } },
        version: {
          number: expectedVersion + 1,
          message: versionMessage,
        },
      };
      if (updateMode === 'ambiguous-success') {
        throw new Error('Confluence returned HTTP 503 after the update was applied.');
      }
      return structuredClone(currentPage);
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
      if (path.includes('/mypermissions')) {
        return response({ permission: canAdminister });
      }

      if (options?.method === 'PUT' && jiraWriteMode === 'success') {
        currentRecord = JSON.parse(options.body);
      }

      return response({
        ok: jiraWriteMode === 'success',
        status: jiraWriteMode === 'success' ? 200 : 503,
      });
    },
  };

  return {
    dependencies,
    calls,
    stages,
    logs,
    getRecord: () => structuredClone(currentRecord),
    getPage: () => structuredClone(currentPage),
  };
}

function syncPayload(overrides = {}) {
  return {
    issueKey: 'REG-42',
    expectedRecordVersion: 1,
    expectedConfluenceVersion: 4,
    confirmation,
    ...overrides,
  };
}

test('synchronization action updates and verifies only the linked draft', async () => {
  const record = makeRecord();
  const originalPage = makePage(record);
  const harness = createHarness({ record, page: originalPage });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.pageStatus, 'draft');
  assert.equal(result.confluenceVersion, 5);
  assert.deepEqual(result.changedSections, ['failureRisk']);
  assert.equal(harness.getPage().status, 'draft');
  assert.ok(harness.getPage().body.storage.value.includes('Current failureRisk statement.'));
  assert.equal(harness.getRecord().confluence.syncStatus, 'synced');
  assert.equal(harness.getRecord().confluence.lastSynchronizedRecordVersion, 1);
  assert.equal(harness.getRecord().confluence.lastSyncOperationId, result.operationId);
  assert.equal(harness.calls.filter((call) => call.type === 'update-page').length, 1);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
});

test('synchronization reconciles Jira metadata without creating a duplicate page version', async () => {
  const record = makeRecord();
  const page = makePage(record, {
    version: { number: 7, message: 'Existing draft' },
    body: { storage: { value: renderHandoverPageBody(record, record.confluence.regulationTags) } },
  });
  const harness = createHarness({ record, page });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload({ expectedConfluenceVersion: 7 }),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(result.changedSections.length, 0);
  assert.equal(result.confluenceVersion, 7);
  assert.equal(harness.calls.filter((call) => call.type === 'update-page').length, 0);
  assert.equal(harness.getRecord().confluence.syncStatus, 'synced');
});

test('synchronization refuses stale versions, published pages, and non-admin actors', async () => {
  const stale = createHarness();
  const staleResult = await synchronizeHandoverToConfluenceImpl(
    syncPayload({ expectedRecordVersion: 2 }),
    { accountId: 'expert-1' },
    stale.dependencies
  );
  assert.equal(staleResult.success, false);
  assert.match(staleResult.message, /Jira version conflict/);
  assert.equal(stale.calls.some((call) => call.type === 'update-page'), false);

  const publishedPage = makePage(makeRecord(), { status: 'current' });
  const published = createHarness({ page: publishedPage });
  const publishedResult = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    published.dependencies
  );
  assert.equal(publishedResult.success, false);
  assert.match(publishedResult.message, /no longer a draft/);
  assert.equal(published.calls.some((call) => call.type === 'update-page'), false);

  const otherOwnerRecord = makeRecord({ capturedBy: 'other-expert' });
  const denied = createHarness({ record: otherOwnerRecord, canAdminister: false });
  const deniedResult = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'ordinary-user' },
    denied.dependencies
  );
  assert.equal(deniedResult.success, false);
  assert.match(deniedResult.message, /Synchronization denied/);
  assert.equal(denied.calls.some((call) => call.type === 'update-page'), false);
});

test('partial Jira metadata failure can be retried without a second Confluence update', async () => {
  const originalRecord = makeRecord();
  const originalPage = makePage(originalRecord);
  const failedAttempt = createHarness({
    record: originalRecord,
    page: originalPage,
    jiraWriteMode: 'failure',
  });
  const failed = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    failedAttempt.dependencies
  );

  assert.equal(failed.success, false);
  assert.equal(failed.partialSuccess, true);
  assert.equal(failedAttempt.calls.filter((call) => call.type === 'update-page').length, 1);
  assert.equal(failedAttempt.calls.some((call) => call.type === 'lock-delete'), false);
  assert.equal(failedAttempt.getRecord().confluence.syncStatus, 'revision-pending');

  const pageAfterPartial = failedAttempt.getPage();
  const retry = createHarness({
    record: originalRecord,
    page: pageAfterPartial,
    jiraWriteMode: 'success',
  });
  const retried = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    retry.dependencies
  );

  assert.equal(retried.success, true);
  assert.equal(retried.operationId, getSyncOperationId('REG-42', 1, 'expert-1'));
  assert.equal(retry.calls.filter((call) => call.type === 'update-page').length, 0);
  assert.equal(retry.getPage().version.number, 5);
  assert.equal(retry.getRecord().confluence.syncStatus, 'synced');
  assert.equal(retry.getRecord().confluence.lastSyncOperationId, retried.operationId);
});

test('lost Confluence update response is recognized by retry without another page version', async () => {
  const originalRecord = makeRecord();
  const firstAttempt = createHarness({
    record: originalRecord,
    page: makePage(originalRecord),
    updateMode: 'ambiguous-success',
  });
  const failed = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    firstAttempt.dependencies
  );

  assert.equal(failed.success, false);
  assert.match(failed.message, /HTTP 503/);
  assert.equal(firstAttempt.getPage().version.number, 5);
  assert.ok(firstAttempt.stages.some((stage) =>
    stage.stage === 'synchronization-exception' &&
    stage.reconciliationRequired === true
  ));

  const retry = createHarness({
    record: originalRecord,
    page: firstAttempt.getPage(),
  });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    retry.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(retry.calls.filter((call) => call.type === 'update-page').length, 0);
  assert.equal(retry.getPage().version.number, 5);
  assert.equal(retry.getRecord().confluence.syncStatus, 'synced');
});

test('synchronization reports a rejected Confluence update without changing either record', async () => {
  const originalRecord = makeRecord();
  const originalPage = makePage(originalRecord);
  const harness = createHarness({
    record: originalRecord,
    page: originalPage,
    updateMode: 'rejected',
  });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /HTTP 403/);
  assert.equal(harness.getPage().version.number, originalPage.version.number);
  assert.equal(harness.getRecord().confluence.syncStatus, 'revision-pending');
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), true);
  assert.ok(harness.stages.some((stage) =>
    stage.stage === 'synchronization-exception' &&
    stage.reconciliationRequired === true
  ));
});

test('synchronization retains the lock when post-update content verification fails', async () => {
  const harness = createHarness({ verificationFailure: true });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.match(result.message, /could not be verified/);
  assert.equal(harness.calls.some((call) => call.type === 'update-page'), true);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
});

test('synchronization reports partial success when Jira metadata read-back is stale', async () => {
  const original = makeRecord();
  const harness = createHarness({
    record: original,
    metadataReadbackFailure: true,
  });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.equal(result.partialSuccess, true);
  assert.match(result.message, /Jira synchronization metadata could not be verified/);
  assert.equal(harness.getPage().status, 'draft');
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
});

test('operational event storage failure does not abort synchronization', async () => {
  const harness = createHarness({ stageStorageFailure: true });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, true);
  assert.equal(harness.getRecord().confluence.syncStatus, 'synced');
});

test('synchronization records lock contention and releases only its own lock', async () => {
  const harness = createHarness({ lockError: new Error('busy') });
  const result = await synchronizeHandoverToConfluenceImpl(
    syncPayload(),
    { accountId: 'expert-1' },
    harness.dependencies
  );

  assert.equal(result.success, false);
  assert.equal(result.inProgress, true);
  assert.equal(harness.calls.some((call) => call.type === 'lock-delete'), false);
  assert.equal(harness.calls.some((call) => call.type === 'update-page'), false);
  assert.ok(harness.stages.some((stage) => stage.stage === 'mutation-lock-rejected'));
});
