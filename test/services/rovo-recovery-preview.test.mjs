import assert from 'node:assert/strict';
import test from 'node:test';

import {
  previewHandoverRecovery,
  previewHandoverSync,
  queryExpertContext,
} from '../../src/index.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';
import { renderHandoverPageBody } from '../../src/domain/confluence-content.js';

const HANDOVER_PROPERTY = 'regulated-handoff-context.record.v1';
const CAPTURE_PROPERTY = 'regulated-handoff-context.capture.v1';
const sections = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Synthetic ${section} statement.`])
);

function makeRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    issueKey: 'REG-77',
    version: 5,
    capturedBy: 'expert-1',
    capturedAt: '2026-12-01T12:00:00.000Z',
    status: 'draft',
    reviewStatus: 'reviewed',
    verificationStatus: 'unverified',
    sections,
    audit: [],
    confluence: {
      pageId: '91001',
      webUrl: '/wiki/spaces/TEST/pages/91001',
      regulationTags: ['iso-26262-demo'],
      syncStatus: 'synced',
      lastSynchronizedRecordVersion: 5,
    },
    ...overrides,
  };
}

function makePage(record, overrides = {}) {
  return {
    id: '91001',
    status: 'draft',
    title: 'Expert Handover - REG-77',
    spaceId: '910',
    version: { number: 8, message: 'Synthetic acceptance fixture' },
    body: {
      storage: {
        value: renderHandoverPageBody(record, record.confluence.regulationTags),
      },
    },
    _links: { webui: '/wiki/spaces/TEST/pages/91001' },
    ...overrides,
  };
}

function logger() {
  return {
    error() {},
    warn() {},
    log() {},
  };
}

test('Rovo context query exposes a pending interview only when no handover exists', async () => {
  const pending = {
    recordType: 'expert-handover-capture-request',
    status: 'pending',
    issueKey: 'REG-77',
  };
  const reads = [];
  const result = await queryExpertContext(
    { issueKey: 'REG-77' },
    { accountId: 'expert-1' },
    {
      logger: logger(),
      async readProperty(issueKey, propertyKey) {
        reads.push({ issueKey, propertyKey });
        return propertyKey === CAPTURE_PROPERTY ? pending : null;
      },
    }
  );

  assert.equal(result.success, true);
  assert.equal(result.hasHandover, false);
  assert.equal(result.captureRequired, true);
  assert.equal(result.pendingCapture, pending);
  assert.deepEqual(reads.map((read) => read.propertyKey), [
    HANDOVER_PROPERTY,
    CAPTURE_PROPERTY,
    'regulated-handoff-context.profile.v1',
  ]);
});

test('Rovo context query returns an existing draft and suppresses a stale pending request', async () => {
  const draft = {
    recordType: 'expert-handover-draft',
    issueKey: 'REG-77',
    sections: { decisionRationale: 'Synthetic draft only.' },
  };
  const result = await queryExpertContext(
    { issueKey: 'REG-77' },
    { accountId: 'expert-1' },
    {
      logger: logger(),
      async readProperty(_issueKey, propertyKey) {
        return propertyKey === HANDOVER_PROPERTY
          ? draft
          : { recordType: 'expert-handover-capture-request', status: 'pending' };
      },
    }
  );

  assert.equal(result.success, true);
  assert.equal(result.hasHandover, true);
  assert.equal(result.handover, draft);
  assert.equal(result.captureRequired, false);
});

test('Rovo context query fails closed on missing identity or Jira read errors', async (t) => {
  await t.test('missing invoking user', async () => {
    let reads = 0;
    const result = await queryExpertContext(
      { issueKey: 'REG-77' },
      {},
      {
        logger: logger(),
        async readProperty() { reads += 1; return null; },
      }
    );

    assert.equal(result.success, false);
    assert.match(result.message, /invoking Atlassian user/);
    assert.equal(reads, 0);
  });

  await t.test('property read failure', async () => {
    const result = await queryExpertContext(
      { issueKey: 'REG-77' },
      { accountId: 'expert-1' },
      {
        logger: logger(),
        async readProperty() { throw new Error('HTTP 403'); },
      }
    );

    assert.equal(result.success, false);
    assert.equal(result.message, 'HTTP 403');
  });
});

test('sync preview reports linked draft differences without making writes', async () => {
  const record = makeRecord();
  const page = makePage(record, {
    body: {
      storage: {
        value: renderHandoverPageBody(record, record.confluence.regulationTags)
          .replace('Synthetic mitigation statement.', 'Older synthetic mitigation.'),
      },
    },
  });
  const calls = [];
  const result = await previewHandoverSync(
    { issueKey: 'REG-77' },
    { accountId: 'expert-1' },
    {
      logger: logger(),
      async readProperty(issueKey, propertyKey) {
        calls.push({ type: 'read-record', issueKey, propertyKey });
        return record;
      },
      async getPage(pageId) {
        calls.push({ type: 'read-page', pageId });
        return page;
      },
    }
  );

  assert.equal(result.success, true);
  assert.equal(result.pageStatus, 'draft');
  assert.equal(result.bodyChanged, true);
  assert.equal(result.synchronizationRequired, true);
  assert.ok(result.changedSections.includes('mitigation'));
  assert.deepEqual(calls.map((call) => call.type), ['read-record', 'read-page']);
});

test('sync preview refuses published pages and does not attempt an update', async () => {
  const record = makeRecord();
  const calls = [];
  const result = await previewHandoverSync(
    { issueKey: 'REG-77' },
    { accountId: 'expert-1' },
    {
      logger: logger(),
      async readProperty() { calls.push('read-record'); return record; },
      async getPage() {
        calls.push('read-page');
        return makePage(record, { status: 'current' });
      },
    }
  );

  assert.equal(result.success, false);
  assert.equal(result.pageStatus, 'current');
  assert.match(result.message, /not a draft/);
  assert.deepEqual(calls, ['read-record', 'read-page']);
});

test('recovery preview correlates live draft state with filtered, eventually consistent events', async () => {
  const record = makeRecord();
  const page = makePage(record, {
    body: {
      storage: {
        value: renderHandoverPageBody(record, record.confluence.regulationTags)
          .replace('Synthetic mitigation statement.', 'Older synthetic mitigation.'),
      },
    },
  });
  const events = [
    {
      eventId: 'event-1',
      operationId: 'operation-1',
      issueKey: 'REG-77',
      operation: 'confluence-sync',
      eventType: 'operation-partial',
      outcome: 'partial',
      actor: 'admin-1',
      timestamp: '2026-12-04T10:00:00.000Z',
      details: { stage: 'jira-metadata-write', reconciliationRequired: true },
      unexpectedPayload: 'must not escape the allowlist',
    },
    {
      eventId: 'event-2',
      issueKey: 'REG-78',
      operation: 'confluence-sync',
      eventType: 'operation-failed',
      details: { reconciliationRequired: true },
    },
    {
      eventId: 'event-3',
      issueKey: 'REG-77',
      operation: 'expert-capture',
      eventType: 'operation-failed',
    },
  ];
  const calls = [];
  const result = await previewHandoverRecovery(
    { issueKey: 'REG-77' },
    { accountId: 'expert-1' },
    {
      logger: logger(),
      async readProperty(issueKey, propertyKey) {
        calls.push({ type: 'read-record', issueKey, propertyKey });
        return record;
      },
      async listEvents(projectKey, options) {
        calls.push({ type: 'read-events', projectKey, options });
        return {
          events,
          consistency: 'eventually-consistent',
          hasMore: false,
        };
      },
      async getPage(pageId) {
        calls.push({ type: 'read-page', pageId });
        return page;
      },
    }
  );

  assert.equal(result.success, true);
  assert.equal(result.recoveryRequired, true);
  assert.equal(result.bodyChanged, true);
  assert.equal(result.pageStatus, 'draft');
  assert.equal(result.eventFeedConsistency, 'eventually-consistent');
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].eventId, 'event-1');
  assert.equal('unexpectedPayload' in result.events[0], false);
  assert.deepEqual(calls.map((call) => call.type), [
    'read-record',
    'read-events',
    'read-record',
    'read-page',
  ]);
  assert.equal(calls.some((call) => call.type.includes('write')), false);
});

test('recovery preview blocks unlinked records and preserves read-only behavior on sync-preview failure', async (t) => {
  await t.test('unlinked record', async () => {
    const record = makeRecord({ confluence: null });
    let eventReads = 0;
    const result = await previewHandoverRecovery(
      { issueKey: 'REG-77' },
      { accountId: 'expert-1' },
      {
        logger: logger(),
        async readProperty() { return record; },
        async listEvents() { eventReads += 1; return { events: [] }; },
      }
    );

    assert.equal(result.success, false);
    assert.match(result.message, /No linked Confluence page/);
    assert.equal(eventReads, 0);
  });

  await t.test('sync preview failure', async () => {
    const record = makeRecord();
    const calls = [];
    const result = await previewHandoverRecovery(
      { issueKey: 'REG-77' },
      { accountId: 'expert-1' },
      {
        logger: logger(),
        async readProperty() { return record; },
        async listEvents() {
          return {
            events: [],
            consistency: 'eventually-consistent',
          };
        },
        async previewSync() {
          calls.push('preview');
          return { success: false, message: 'Page cannot be read.' };
        },
      }
    );

    assert.equal(result.success, false);
    assert.equal(result.message, 'Page cannot be read.');
    assert.deepEqual(calls, ['preview']);
  });
});
