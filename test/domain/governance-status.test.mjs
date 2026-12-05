import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CAPTURE_OVERDUE_HOURS,
  getLifecycleStatus,
  getOverdueReasons,
  REVIEW_OVERDUE_DAYS,
  SYNC_OVERDUE_HOURS,
} from '../../src/domain/governance-status.js';

const now = Date.parse('2026-12-10T12:00:00.000Z');
const hoursBefore = (hours) => new Date(now - hours * 60 * 60 * 1000).toISOString();
const daysBefore = (days) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

function expertRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    version: 2,
    reviewStatus: 'pending-human-review',
    capturedAt: hoursBefore(1),
    ...overrides,
  };
}

test('getLifecycleStatus maps capture, draft, unknown, and review states', () => {
  assert.equal(getLifecycleStatus(null, { status: 'pending' }), 'Capture pending');
  assert.equal(getLifecycleStatus(null, null), 'No handover');
  assert.equal(getLifecycleStatus({ recordType: 'expert-handover-draft' }), 'Draft');
  assert.equal(getLifecycleStatus({ recordType: 'future-record' }), 'Unknown record');
  assert.equal(getLifecycleStatus(expertRecord(), null), 'Awaiting review');
  assert.equal(
    getLifecycleStatus(expertRecord({ lastRevisedAt: hoursBefore(1) }), null),
    'Revision awaiting review'
  );
  assert.equal(
    getLifecycleStatus(expertRecord({ reviewStatus: 'changes-requested' }), null),
    'Changes requested'
  );
});

test('getLifecycleStatus distinguishes reviewed and synchronized versions', () => {
  assert.equal(
    getLifecycleStatus(expertRecord({ reviewStatus: 'reviewed' }), null),
    'Reviewed - not linked'
  );
  assert.equal(
    getLifecycleStatus(expertRecord({
      reviewStatus: 'reviewed',
      confluence: {
        pageId: '123',
        syncStatus: 'synced',
        lastSynchronizedRecordVersion: 2,
      },
    }), null),
    'Synchronized'
  );
  assert.equal(
    getLifecycleStatus(expertRecord({
      reviewStatus: 'reviewed',
      confluence: {
        pageId: '123',
        syncStatus: 'synced',
        lastSynchronizedRecordVersion: 1,
      },
    }), null),
    'Confluence sync pending'
  );
  assert.equal(
    getLifecycleStatus(expertRecord({ reviewStatus: 'unexpected' }), null),
    'Needs inspection'
  );
});

test('overdue thresholds are strict and future dates are not overdue', () => {
  const captureRequest = { status: 'pending', requestedAt: hoursBefore(CAPTURE_OVERDUE_HOURS) };
  assert.deepEqual(getOverdueReasons(null, captureRequest, now), []);
  assert.deepEqual(
    getOverdueReasons(null, {
      ...captureRequest,
      requestedAt: hoursBefore(CAPTURE_OVERDUE_HOURS + 1),
    }, now),
    ['Capture request overdue']
  );
  assert.deepEqual(
    getOverdueReasons(null, {
      status: 'pending',
      requestedAt: new Date(now + 1000).toISOString(),
    }, now),
    []
  );
});

test('review overdue uses the latest revision time and strict day threshold', () => {
  assert.deepEqual(
    getOverdueReasons(expertRecord({ capturedAt: daysBefore(REVIEW_OVERDUE_DAYS) }), null, now),
    []
  );
  assert.deepEqual(
    getOverdueReasons(expertRecord({ capturedAt: daysBefore(REVIEW_OVERDUE_DAYS + 1) }), null, now),
    ['Independent review overdue']
  );
  assert.deepEqual(
    getOverdueReasons(expertRecord({
      capturedAt: daysBefore(REVIEW_OVERDUE_DAYS + 2),
      lastRevisedAt: hoursBefore(12),
    }), null, now),
    []
  );
  assert.deepEqual(
    getOverdueReasons(expertRecord({
      capturedAt: hoursBefore(1),
      lastRevisedAt: daysBefore(REVIEW_OVERDUE_DAYS + 1),
    }), null, now),
    ['Revision review overdue']
  );
});

test('synchronization overdue requires a linked, out-of-date Confluence page', () => {
  const unsynchronized = expertRecord({
    capturedAt: hoursBefore(SYNC_OVERDUE_HOURS + 1),
    confluence: {
      pageId: '123',
      syncStatus: 'pending',
      lastSynchronizedRecordVersion: 1,
    },
  });

  assert.deepEqual(
    getOverdueReasons(unsynchronized, null, now),
    ['Confluence synchronization overdue']
  );
  assert.deepEqual(
    getOverdueReasons(expertRecord({
      capturedAt: hoursBefore(SYNC_OVERDUE_HOURS + 1),
      confluence: {
        pageId: '123',
        syncStatus: 'synced',
        lastSynchronizedRecordVersion: 2,
      },
    }), null, now),
    []
  );
});

test('invalid or missing timestamps do not create false overdue flags', () => {
  assert.deepEqual(
    getOverdueReasons(expertRecord({ capturedAt: 'not-a-date' }), {
      status: 'pending',
      requestedAt: 'not-a-date',
    }, now),
    []
  );
  assert.deepEqual(
    getOverdueReasons(expertRecord({ capturedAt: null }), null, now),
    []
  );
});
