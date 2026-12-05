import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildRevisionRecord,
  MAX_RECORD_SIZE_BYTES,
  MAX_REVISION_SNAPSHOTS,
} from '../../src/domain/revision.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';

const revisedAt = '2026-12-04T12:00:00.000Z';

function makeRecord(overrides = {}) {
  return {
    schemaVersion: 1,
    recordType: 'expert-handover',
    status: 'draft',
    version: 5,
    capturedAt: '2026-11-01T12:00:00.000Z',
    capturedBy: 'expert-1',
    source: 'rovo-expert-interview',
    sections: Object.fromEntries(HANDOVER_SECTIONS.map((section) => [section, `${section} old`])),
    confirmation: { confirmedBy: 'expert-1' },
    reviewStatus: 'reviewed',
    verificationStatus: 'evidence-partially-verified',
    lastReview: { reviewer: 'reviewer-1', decision: 'reviewed' },
    reviews: [{ reviewer: 'reviewer-1', decision: 'reviewed' }],
    audit: [{ event: 'CAPTURED' }],
    confluence: {
      pageId: '123',
      syncStatus: 'synced',
      lastSynchronizedRecordVersion: 5,
    },
    revisionHistory: [],
    ...overrides,
  };
}

function changedSections(record) {
  return {
    ...record.sections,
    mitigation: 'mitigation updated',
  };
}

function build(record = makeRecord(), sections = changedSections(record)) {
  return buildRevisionRecord(record, {
    issueKey: 'REG-42',
    actor: 'expert-1',
    sections,
    revisionReason: 'Clarified the mitigation after review.',
    revisionConfirmation: 'I confirm these five sections reflect my statements.',
    revisedAt,
  });
}

test('buildRevisionRecord preserves prior version and returns pending unverified revision', () => {
  const original = makeRecord();
  const originalSnapshot = structuredClone(original);
  const result = build(original);
  const revised = result.updatedRecord;

  assert.equal(revised.version, 6);
  assert.equal(revised.status, 'draft');
  assert.equal(revised.reviewStatus, 'pending-human-review');
  assert.equal(revised.verificationStatus, 'unverified');
  assert.equal(revised.lastReview, null);
  assert.equal(revised.capturedBy, original.capturedBy);
  assert.equal(revised.capturedAt, original.capturedAt);
  assert.deepEqual(result.changedSections, ['mitigation']);
  assert.equal(result.revisionNumber, 1);
  assert.equal(revised.revision.previousVersion, 5);
  assert.equal(revised.revision.newVersion, 6);
  assert.equal(revised.revision.operationId, 'REG-42:5:expert-1:2026-12-04T12:00:00.000Z');
  assert.equal(revised.confluence.syncStatus, 'revision-pending');
  assert.equal(revised.confluence.revisionPendingVersion, 6);
  assert.equal(revised.revision.confluenceSyncRequired, true);
  assert.deepEqual(original, originalSnapshot);
});

test('buildRevisionRecord stores a non-recursive previous-version snapshot', () => {
  const record = makeRecord({
    revisionHistory: [{ version: 4, sections: { archived: true } }],
  });
  const result = build(record);
  const [olderSnapshot, previous] = result.updatedRecord.revisionHistory;

  assert.equal(olderSnapshot.version, 4);
  assert.equal(previous.version, 5);
  assert.deepEqual(previous.sections, record.sections);
  assert.equal(previous.reviewStatus, 'reviewed');
  assert.equal(previous.verificationStatus, 'evidence-partially-verified');
  assert.equal(previous.preservedBy, 'expert-1');
  assert.equal(previous.preservedAt, revisedAt);
  assert.equal(Object.hasOwn(previous, 'revisionHistory'), false);
});

test('buildRevisionRecord allows changes-requested and tracks multiple revisions', () => {
  const record = makeRecord({
    version: 9,
    reviewStatus: 'changes-requested',
    revisionHistory: [{ version: 8 }],
  });
  const result = build(record);

  assert.equal(result.updatedRecord.version, 10);
  assert.equal(result.revisionNumber, 2);
  assert.deepEqual(result.updatedRecord.revisionHistory.map((item) => item.version), [8, 9]);
});

test('buildRevisionRecord rejects unreviewed records and unchanged sections', () => {
  assert.throws(
    () => build(makeRecord({ reviewStatus: 'pending-human-review' })),
    /not eligible for revision/
  );
  assert.throws(
    () => build(makeRecord(), makeRecord().sections),
    /No section changes/
  );
  assert.throws(
    () => build(makeRecord({ recordType: 'expert-handover-draft' })),
    /promoted expert handover is required/
  );
});

test('buildRevisionRecord refuses to discard history at the snapshot cap', () => {
  const capped = makeRecord({
    revisionHistory: Array.from({ length: MAX_REVISION_SNAPSHOTS }, (_, version) => ({ version })),
  });

  assert.throws(
    () => build(capped),
    new RegExp(`maximum of ${MAX_REVISION_SNAPSHOTS} preserved revision snapshots`)
  );
});

test('buildRevisionRecord enforces the serialized Jira property size limit', () => {
  const oversized = makeRecord({
    audit: [{ event: 'LARGE_LEGACY_ENTRY', details: 'x'.repeat(MAX_RECORD_SIZE_BYTES) }],
  });

  assert.throws(
    () => build(oversized),
    /safe Jira property size limit/
  );
});
