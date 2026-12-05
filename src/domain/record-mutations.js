import {
  calculateVerificationStatus,
  HANDOVER_SECTIONS,
} from './handover.js';
import { MAX_RECORD_SIZE_BYTES } from './revision.js';

export function assertIndependentReviewer(record, actor) {
  if (
    record?.capturedBy === actor ||
    record?.lastRevisedBy === actor
  ) {
    throw new Error(
      'Independent review required. The original expert or the person who made the latest revision cannot review this handover.'
    );
  }
}

// Build a confirmed capture or draft promotion without mutating the draft.
export function buildCaptureRecord(existingRecord, {
  issueKey,
  actor,
  sections,
  confirmationSummary,
  capturedAt,
}) {
  if (
    existingRecord &&
    !['expert-handover-draft', 'expert-handover'].includes(existingRecord.recordType)
  ) {
    throw new Error(
      'The existing Jira property has an unsupported record type. Promotion was stopped to protect the data.'
    );
  }

  if (existingRecord?.recordType === 'expert-handover') {
    throw new Error('An expert handover already exists and cannot be overwritten.');
  }

  const promotedFromDraft =
    existingRecord?.recordType === 'expert-handover-draft';
  const previousVersion = Number(existingRecord?.version || 0);
  const operationId = [
    issueKey,
    existingRecord?.capturedAt || 'initial-capture',
    actor,
  ].join(':');
  const previousAudit = Array.isArray(existingRecord?.audit)
    ? existingRecord.audit
    : [];
  const sourceDraft = promotedFromDraft
    ? {
      recordType: existingRecord.recordType,
      capturedAt: existingRecord.capturedAt,
      capturedBy: existingRecord.capturedBy ?? null,
      sections: existingRecord.sections ?? {},
    }
    : null;
  const auditEvent = {
    event: promotedFromDraft
      ? 'DRAFT_PROMOTED_TO_EXPERT'
      : 'EXPERT_HANDOVER_CAPTURED',
    actor,
    timestamp: capturedAt,
    previousVersion,
    newVersion: previousVersion + 1,
    operationId,
    confirmationSummary,
  };
  const record = {
    schemaVersion: 1,
    recordType: 'expert-handover',
    status: 'draft',
    verificationStatus: 'unverified',
    reviewStatus: 'pending-human-review',
    issueKey,
    version: previousVersion + 1,
    capturedBy: actor,
    capturedAt,
    source: 'rovo-expert-interview',
    sections,
    sourceDraft,
    promotion: {
      operationId,
      promotedFromDraft,
      sourceDraftCapturedAt: sourceDraft?.capturedAt ?? null,
    },
    confirmation: {
      confirmedBy: actor,
      confirmedAt: capturedAt,
      summary: confirmationSummary,
    },
    audit: [...previousAudit, auditEvent].slice(-50),
  };
  const recordSizeBytes = new TextEncoder()
    .encode(JSON.stringify(record))
    .length;

  if (recordSizeBytes > MAX_RECORD_SIZE_BYTES) {
    throw new Error(
      'The handover record is too large to save safely. Reduce the draft or response length before promoting it.'
    );
  }

  return {
    record,
    operationId,
    promotedFromDraft,
    recordSizeBytes,
  };
}

// Build the independent review version while preserving the expert's original
// sections and capture attribution.
export function buildReviewedRecord(record, {
  actor,
  decision,
  reviewComments,
  evidenceAssessments,
  reviewedAt,
}) {
  if (record?.recordType !== 'expert-handover') {
    throw new Error('No promoted expert handover exists to review.');
  }

  if (!['reviewed', 'changes-requested'].includes(decision)) {
    throw new Error('The review decision must be reviewed or changes-requested.');
  }

  if (!reviewComments || reviewComments.length > 4000) {
    throw new Error('Review comments must be present and no longer than 4,000 characters.');
  }

  const currentVersion = Number(record.version || 1);
  const verificationStatus = calculateVerificationStatus(evidenceAssessments);
  const review = {
    decision,
    reviewer: actor,
    reviewedAt,
    reviewedVersion: currentVersion,
    comments: reviewComments,
    evidenceAssessments,
    verificationStatus,
  };
  const updatedRecord = {
    ...record,
    version: currentVersion + 1,
    reviewStatus: decision,
    verificationStatus,
    lastReview: review,
    reviews: [
      ...(Array.isArray(record.reviews) ? record.reviews : []),
      review,
    ].slice(-25),
    audit: [
      ...(Array.isArray(record.audit) ? record.audit : []),
      {
        event: decision === 'reviewed'
          ? 'EXPERT_HANDOVER_REVIEWED'
          : 'EXPERT_HANDOVER_CHANGES_REQUESTED',
        actor,
        timestamp: reviewedAt,
        previousVersion: currentVersion,
        newVersion: currentVersion + 1,
        verificationStatus,
      },
    ].slice(-50),
  };
  const recordSizeBytes = new TextEncoder()
    .encode(JSON.stringify(updatedRecord))
    .length;

  if (recordSizeBytes > MAX_RECORD_SIZE_BYTES) {
    throw new Error(
      'The reviewed handover exceeds the safe Jira property size limit.'
    );
  }

  // Ensure the builder never silently drops one of the five source sections.
  for (const section of HANDOVER_SECTIONS) {
    if (updatedRecord.sections?.[section] !== record.sections?.[section]) {
      throw new Error('Review must preserve the expert handover sections.');
    }
  }

  return {
    updatedRecord,
    review,
    verificationStatus,
    recordSizeBytes,
  };
}
