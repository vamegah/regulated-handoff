import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertIndependentReviewer,
  buildCaptureRecord,
  buildReviewedRecord,
} from '../../src/domain/record-mutations.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';
import { MAX_RECORD_SIZE_BYTES } from '../../src/domain/revision.js';

const capturedAt = '2026-12-04T12:00:00.000Z';
const sections = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Confirmed ${section}.`])
);

function makeDraft(overrides = {}) {
  return {
    recordType: 'expert-handover-draft',
    version: 2,
    capturedAt: '2026-12-03T10:00:00.000Z',
    capturedBy: 'expert-1',
    sections: { draft: 'preserve this draft' },
    audit: [{ event: 'DRAFT_CREATED' }],
    ...overrides,
  };
}

function makeExpertRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    version: 1,
    capturedBy: 'expert-1',
    sections,
    reviewStatus: 'pending-human-review',
    verificationStatus: 'unverified',
    audit: [],
    reviews: [],
    ...overrides,
  };
}

function validReview(overrides = {}) {
  return {
    actor: 'reviewer-1',
    decision: 'reviewed',
    reviewComments: 'Reviewed the handover sections and rationale.',
    evidenceAssessments: [],
    reviewedAt: capturedAt,
    ...overrides,
  };
}

test('buildCaptureRecord creates the first confirmed expert version', () => {
  const result = buildCaptureRecord(null, {
    issueKey: 'REG-42',
    actor: 'expert-1',
    sections,
    confirmationSummary: 'The expert confirmed all five sections.',
    capturedAt,
  });
  const record = result.record;

  assert.equal(result.promotedFromDraft, false);
  assert.equal(result.operationId, 'REG-42:initial-capture:expert-1');
  assert.equal(record.recordType, 'expert-handover');
  assert.equal(record.version, 1);
  assert.equal(record.reviewStatus, 'pending-human-review');
  assert.equal(record.verificationStatus, 'unverified');
  assert.deepEqual(record.sections, sections);
  assert.equal(record.sourceDraft, null);
  assert.equal(record.confirmation.confirmedBy, 'expert-1');
  assert.equal(record.audit[0].event, 'EXPERT_HANDOVER_CAPTURED');
  assert.ok(result.recordSizeBytes < MAX_RECORD_SIZE_BYTES);
});

test('buildCaptureRecord promotes a draft without discarding its snapshot or audit', () => {
  const draft = makeDraft();
  const originalDraft = structuredClone(draft);
  const result = buildCaptureRecord(draft, {
    issueKey: 'REG-42',
    actor: 'expert-1',
    sections,
    confirmationSummary: 'The expert confirmed all five sections.',
    capturedAt,
  });

  assert.equal(result.promotedFromDraft, true);
  assert.equal(result.record.version, 3);
  assert.equal(result.record.sourceDraft.recordType, 'expert-handover-draft');
  assert.equal(result.record.sourceDraft.capturedAt, draft.capturedAt);
  assert.equal(result.record.sourceDraft.capturedBy, draft.capturedBy);
  assert.deepEqual(result.record.sourceDraft.sections, draft.sections);
  assert.equal(result.record.audit[0].event, 'DRAFT_CREATED');
  assert.equal(result.record.audit[1].event, 'DRAFT_PROMOTED_TO_EXPERT');
  assert.deepEqual(draft, originalDraft);
});

test('buildCaptureRecord protects completed and unknown record types', () => {
  for (const recordType of ['expert-handover', 'future-record']) {
    assert.throws(
      () => buildCaptureRecord({ recordType }, {
        issueKey: 'REG-42',
        actor: 'expert-1',
        sections,
        confirmationSummary: 'Confirmed all sections.',
        capturedAt,
      }),
      /already exists|unsupported record type/
    );
  }
});

test('buildCaptureRecord enforces the serialized property size limit', () => {
  const oversizedDraft = makeDraft({
    audit: [{ event: 'LEGACY', details: 'x'.repeat(MAX_RECORD_SIZE_BYTES) }],
  });

  assert.throws(
    () => buildCaptureRecord(oversizedDraft, {
      issueKey: 'REG-42',
      actor: 'expert-1',
      sections,
      confirmationSummary: 'Confirmed all sections.',
      capturedAt,
    }),
    /too large to save safely/
  );
});

test('assertIndependentReviewer rejects the original expert and latest reviser', () => {
  const record = makeExpertRecord({ lastRevisedBy: 'reviser-2' });

  assert.throws(
    () => assertIndependentReviewer(record, 'expert-1'),
    /Independent review required/
  );
  assert.throws(
    () => assertIndependentReviewer(record, 'reviser-2'),
    /Independent review required/
  );
  assert.doesNotThrow(() => assertIndependentReviewer(record, 'reviewer-3'));
});

test('buildReviewedRecord increments the version while preserving expert statements', () => {
  const original = makeExpertRecord();
  const originalSections = structuredClone(original.sections);
  const result = buildReviewedRecord(original, validReview());

  assert.equal(result.updatedRecord.version, 2);
  assert.equal(result.updatedRecord.reviewStatus, 'reviewed');
  assert.equal(result.updatedRecord.verificationStatus, 'unverified');
  assert.equal(result.updatedRecord.capturedBy, 'expert-1');
  assert.deepEqual(result.updatedRecord.sections, originalSections);
  assert.equal(result.review.reviewedVersion, 1);
  assert.equal(result.review.reviewer, 'reviewer-1');
  assert.equal(result.updatedRecord.audit[0].event, 'EXPERT_HANDOVER_REVIEWED');
  assert.equal(result.recordSizeBytes, new TextEncoder().encode(JSON.stringify(result.updatedRecord)).length);
  assert.equal(original.version, 1);
});

test('buildReviewedRecord records changes-requested without rewriting sections', () => {
  const original = makeExpertRecord();
  const result = buildReviewedRecord(original, validReview({
    decision: 'changes-requested',
  }));

  assert.equal(result.updatedRecord.reviewStatus, 'changes-requested');
  assert.equal(result.updatedRecord.version, 2);
  assert.deepEqual(result.updatedRecord.sections, sections);
  assert.equal(result.updatedRecord.audit[0].event, 'EXPERT_HANDOVER_CHANGES_REQUESTED');
});

test('buildReviewedRecord derives evidence status from all five inspected sections', () => {
  const evidenceAssessments = HANDOVER_SECTIONS.map((section) => ({
    section,
    reference: `TEST-${section}`,
    title: `Evidence for ${section}`,
    assessment: 'supports',
    inspected: true,
    inspectionNotes: 'Inspected the result and conditions.',
    reviewedBy: 'reviewer-1',
    reviewedAt: capturedAt,
  }));

  const result = buildReviewedRecord(makeExpertRecord(), validReview({
    evidenceAssessments,
  }));

  assert.equal(result.verificationStatus, 'evidence-verified');
  assert.equal(result.updatedRecord.verificationStatus, 'evidence-verified');
});

test('buildReviewedRecord validates record type, decision, comments, and property size', () => {
  assert.throws(
    () => buildReviewedRecord({ recordType: 'expert-handover-draft' }, validReview()),
    /promoted expert handover/
  );
  assert.throws(
    () => buildReviewedRecord(makeExpertRecord(), validReview({ decision: 'approved' })),
    /decision must be reviewed or changes-requested/
  );
  assert.throws(
    () => buildReviewedRecord(makeExpertRecord(), validReview({ reviewComments: '' })),
    /comments must be present/
  );
  assert.throws(
    () => buildReviewedRecord(makeExpertRecord({
      audit: [{ details: 'x'.repeat(MAX_RECORD_SIZE_BYTES) }],
    }), validReview()),
    /safe Jira property size limit/
  );
});
