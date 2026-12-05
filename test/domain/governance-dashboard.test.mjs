import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildDashboard,
  getPropertyValue,
} from '../../src/domain/governance-dashboard.js';

const RECORD_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_KEY = 'regulated-handoff-context.capture.v1';
const now = Date.parse('2026-12-10T12:00:00.000Z');
const hoursBefore = (hours) => new Date(now - hours * 60 * 60 * 1000).toISOString();
const daysBefore = (days) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

function issue(key, record, captureRequest, extra = {}) {
  return {
    key,
    id: key,
    fields: { summary: `${key} summary`, status: { name: 'In Progress' } },
    properties: {
      [RECORD_KEY]: record ? { value: record } : null,
      [CAPTURE_KEY]: captureRequest ? { value: captureRequest } : null,
    },
    ...extra,
  };
}

function handover(overrides = {}) {
  return {
    recordType: 'expert-handover',
    version: 1,
    reviewStatus: 'pending-human-review',
    capturedAt: hoursBefore(1),
    sections: { outstandingKnowledge: 'Review the operator sequence.' },
    ...overrides,
  };
}

test('getPropertyValue accepts direct, wrapped, nested, and JSON-string values', () => {
  const direct = { value: { recordType: 'expert-handover' } };
  assert.deepEqual(getPropertyValue({ properties: { key: direct } }, 'key'), direct.value);
  assert.deepEqual(
    getPropertyValue({ properties: { properties: { key: direct } } }, 'key'),
    direct.value
  );
  assert.deepEqual(
    getPropertyValue({ properties: { key: JSON.stringify(direct.value) } }, 'key'),
    direct.value
  );
  assert.equal(getPropertyValue({ properties: { key: 'ordinary text' } }, 'key'), 'ordinary text');
  assert.equal(getPropertyValue({ properties: {} }, 'missing'), null);
  assert.equal(getPropertyValue({}, 'missing'), null);
});

test('buildDashboard counts lifecycle states and overdue work at a fixed time', () => {
  const issues = [
    issue('REG-1', null, {
      status: 'pending',
      requestedAt: hoursBefore(49),
      audit: [{ event: 'CAPTURE_REQUEST_CREATED', actor: 'expert', timestamp: hoursBefore(49) }],
    }),
    issue('REG-2', handover({
      capturedAt: daysBefore(6),
      audit: [{ event: 'EXPERT_HANDOVER_CAPTURED', actor: 'expert', timestamp: daysBefore(6) }],
    }), null),
    issue('REG-3', handover({
      version: 2,
      capturedAt: daysBefore(7),
      lastRevisedAt: daysBefore(6),
      confluence: {
        pageId: '100',
        syncStatus: 'revision-pending',
        lastSynchronizedRecordVersion: 1,
      },
    }), null),
    issue('REG-4', handover({ reviewStatus: 'changes-requested' }), null),
    issue('REG-5', handover({
      reviewStatus: 'reviewed',
      confluence: {
        pageId: '200',
        syncStatus: 'synced',
        lastSynchronizedRecordVersion: 1,
      },
    }), null),
    issue('REG-6', { recordType: 'expert-handover-draft' }, null),
    issue('REG-7', { recordType: 'unrecognized-record' }, null),
  ];

  const dashboard = buildDashboard(issues, now);

  assert.deepEqual(dashboard.metrics, {
    issuesScanned: 7,
    handoverRecords: 6,
    pendingCaptures: 1,
    awaitingReview: 2,
    changesRequested: 1,
    revisionsAwaitingReview: 1,
    synchronizationPending: 1,
    synchronized: 1,
    overdue: 3,
    knowledgeGaps: 4,
  });
  assert.equal(dashboard.entries[0].lifecycleStatus, 'Capture pending');
  assert.equal(dashboard.entries[2].lifecycleStatus, 'Revision awaiting review');
  assert.deepEqual(dashboard.entries[2].overdueReasons, [
    'Revision review overdue',
    'Confluence synchronization overdue',
  ]);
  assert.equal(dashboard.entries[5].lifecycleStatus, 'Draft');
  assert.equal(dashboard.entries[6].lifecycleStatus, 'Unknown record');
  assert.equal(dashboard.attentionItems[0].issueKey, 'REG-3');
});

test('buildDashboard sorts recent lifecycle events, ignores missing times, and caps the list', () => {
  const audit = Array.from({ length: 12 }, (_, index) => ({
    event: `EVENT_${index}`,
    actor: `account-${index}`,
    timestamp: new Date(now - index * 1000).toISOString(),
  }));
  audit.push({ event: 'NO_TIMESTAMP' });

  const dashboard = buildDashboard([
    issue('REG-1', handover({ audit }), null),
  ], now);

  assert.equal(dashboard.recentEvents.length, 10);
  assert.equal(dashboard.recentEvents[0].event, 'EVENT_0');
  assert.equal(dashboard.recentEvents[9].event, 'EVENT_9');
  assert.ok(dashboard.recentEvents.every((event) => event.timestamp));
});

test('buildDashboard supplies safe display defaults and empty metrics', () => {
  const dashboard = buildDashboard([
    {
      key: 'REG-1',
      fields: {},
      properties: {},
    },
  ], now);

  assert.equal(dashboard.entries[0].summary, 'Untitled issue');
  assert.equal(dashboard.entries[0].jiraStatus, 'Unknown');
  assert.equal(dashboard.entries[0].lifecycleStatus, 'No handover');
  assert.equal(dashboard.metrics.issuesScanned, 1);
  assert.equal(dashboard.metrics.handoverRecords, 0);
  assert.equal(dashboard.attentionItems.length, 0);
  assert.deepEqual(dashboard.recentEvents, []);
});
