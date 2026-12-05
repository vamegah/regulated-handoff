import { REVIEWABLE_SECTIONS } from './handover.js';

export const MAX_REVISION_SNAPSHOTS = 10;
export const MAX_RECORD_SIZE_BYTES = 28000;

// Build the next revision without mutating the source record. This is the
// policy boundary used by the Jira mutation flow and its unit tests.
export function buildRevisionRecord(record, {
  issueKey,
  actor,
  sections,
  revisionReason,
  revisionConfirmation,
  revisedAt,
}) {
  if (
    !record ||
    record.recordType !== 'expert-handover'
  ) {
    throw new Error('A promoted expert handover is required for revision.');
  }

  if (!['reviewed', 'changes-requested'].includes(record.reviewStatus)) {
    throw new Error(
      'This handover is not eligible for revision. It must first receive a human review decision of reviewed or changes-requested.'
    );
  }

  const currentVersion = Number(record.version || 1);
  const previousSections = record.sections ?? {};
  const changedSections = REVIEWABLE_SECTIONS.filter(
    (section) =>
      String(previousSections[section] ?? '').trim() !== sections[section]
  );

  if (changedSections.length === 0) {
    throw new Error(
      'No section changes were detected. A revision must change at least one of the five handover sections.'
    );
  }

  const previousSnapshots = Array.isArray(record.revisionHistory)
    ? record.revisionHistory
    : [];

  if (previousSnapshots.length >= MAX_REVISION_SNAPSHOTS) {
    throw new Error(
      `The maximum of ${MAX_REVISION_SNAPSHOTS} preserved revision snapshots has been reached. Archive the record through an approved process before creating another revision.`
    );
  }

  const operationId = [issueKey, currentVersion, actor, revisedAt].join(':');

  // Store the prior version once. Do not recursively copy revisionHistory.
  const previousSnapshot = {
    version: currentVersion,
    status: record.status,
    capturedAt: record.capturedAt,
    capturedBy: record.capturedBy,
    source: record.source,
    sections: record.sections ?? {},
    confirmation: record.confirmation ?? null,
    reviewStatus: record.reviewStatus,
    verificationStatus: record.verificationStatus,
    lastReview: record.lastReview ?? null,
    reviews: Array.isArray(record.reviews) ? record.reviews : [],
    revision: record.revision ?? null,
    confluence: record.confluence ?? null,
    preservedAt: revisedAt,
    preservedBy: actor,
  };

  const revisionNumber = previousSnapshots.length + 1;
  const previousAudit = Array.isArray(record.audit) ? record.audit : [];
  const updatedRecord = {
    ...record,
    capturedBy: record.capturedBy,
    capturedAt: record.capturedAt,
    version: currentVersion + 1,
    status: 'draft',
    sections,
    reviewStatus: 'pending-human-review',
    verificationStatus: 'unverified',
    lastReview: null,
    reviews: Array.isArray(record.reviews) ? record.reviews : [],
    revisionHistory: [...previousSnapshots, previousSnapshot],
    lastRevisedBy: actor,
    lastRevisedAt: revisedAt,
    revision: {
      operationId,
      revisionNumber,
      previousVersion: currentVersion,
      newVersion: currentVersion + 1,
      revisedBy: actor,
      revisedAt,
      reason: revisionReason,
      confirmation: revisionConfirmation,
      changedSections,
      confluenceSyncRequired: Boolean(record.confluence?.pageId),
    },
    ...(record.confluence?.pageId
      ? {
        confluence: {
          ...record.confluence,
          syncStatus: 'revision-pending',
          revisionPendingVersion: currentVersion + 1,
        },
      }
      : {}),
    audit: [
      ...previousAudit,
      {
        event: 'EXPERT_HANDOVER_REVISED',
        actor,
        timestamp: revisedAt,
        operationId,
        previousVersion: currentVersion,
        newVersion: currentVersion + 1,
        revisionNumber,
        reason: revisionReason,
        changedSections,
        reviewStatus: 'pending-human-review',
        verificationStatus: 'unverified',
      },
    ].slice(-50),
  };

  const recordSizeBytes = new TextEncoder()
    .encode(JSON.stringify(updatedRecord))
    .length;

  if (recordSizeBytes > MAX_RECORD_SIZE_BYTES) {
    throw new Error(
      'The revised record exceeds the safe Jira property size limit. No changes were saved. An approved archival process is required before retrying.'
    );
  }

  return {
    updatedRecord,
    operationId,
    revisionNumber,
    changedSections,
    recordSizeBytes,
  };
}
