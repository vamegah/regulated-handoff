// The thresholds are dashboard monitoring indicators, not regulatory
// deadlines. Keep the lifecycle rules pure for deterministic testing.
export const CAPTURE_OVERDUE_HOURS = 48;
export const REVIEW_OVERDUE_DAYS = 5;
export const SYNC_OVERDUE_HOURS = 48;

function parseTimestamp(value) {
  if (!value) {
    return null;
  }

  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function ageInHours(timestamp, now) {
  const parsed = parseTimestamp(timestamp);

  if (parsed === null) {
    return null;
  }

  return Math.max(0, (now - parsed) / (1000 * 60 * 60));
}

function ageInDays(timestamp, now) {
  const hours = ageInHours(timestamp, now);
  return hours === null ? null : hours / 24;
}

export function getLifecycleStatus(record, captureRequest) {
  if (captureRequest?.status === 'pending' && !record) {
    return 'Capture pending';
  }

  if (!record) {
    return 'No handover';
  }

  if (record.recordType === 'expert-handover-draft') {
    return 'Draft';
  }

  if (record.recordType !== 'expert-handover') {
    return 'Unknown record';
  }

  if (record.reviewStatus === 'changes-requested') {
    return 'Changes requested';
  }

  if (
    record.reviewStatus === 'pending-human-review' ||
    !record.reviewStatus
  ) {
    return record.lastRevisedAt
      ? 'Revision awaiting review'
      : 'Awaiting review';
  }

  if (record.reviewStatus === 'reviewed') {
    const hasLinkedPage = Boolean(record.confluence?.pageId);

    if (!hasLinkedPage) {
      return 'Reviewed - not linked';
    }

    const currentVersion = Number(record.version || 1);
    const synchronizedVersion = Number(
      record.confluence?.lastSynchronizedRecordVersion || 0
    );

    if (
      record.confluence?.syncStatus !== 'synced' ||
      synchronizedVersion !== currentVersion
    ) {
      return 'Confluence sync pending';
    }

    return 'Synchronized';
  }

  return 'Needs inspection';
}

export function getOverdueReasons(record, captureRequest, now) {
  const reasons = [];

  if (captureRequest?.status === 'pending' && !record) {
    const age = ageInHours(captureRequest.requestedAt, now);

    if (age !== null && age > CAPTURE_OVERDUE_HOURS) {
      reasons.push('Capture request overdue');
    }
  }

  if (
    record?.recordType === 'expert-handover' &&
    (
      record.reviewStatus === 'pending-human-review' ||
      !record.reviewStatus
    )
  ) {
    const reviewStart = record.lastRevisedAt || record.capturedAt;
    const age = ageInDays(reviewStart, now);

    if (age !== null && age > REVIEW_OVERDUE_DAYS) {
      reasons.push(
        record.lastRevisedAt
          ? 'Revision review overdue'
          : 'Independent review overdue'
      );
    }
  }

  if (
    record?.recordType === 'expert-handover' &&
    record.confluence?.pageId
  ) {
    const currentVersion = Number(record.version || 1);
    const synchronizedVersion = Number(
      record.confluence?.lastSynchronizedRecordVersion || 0
    );
    const syncPending =
      record.confluence?.syncStatus !== 'synced' ||
      synchronizedVersion !== currentVersion;

    if (syncPending) {
      const syncStart = record.lastRevisedAt || record.capturedAt;
      const age = ageInHours(syncStart, now);

      if (age !== null && age > SYNC_OVERDUE_HOURS) {
        reasons.push('Confluence synchronization overdue');
      }
    }
  }

  return reasons;
}
