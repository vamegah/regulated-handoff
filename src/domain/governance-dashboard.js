import {
  getLifecycleStatus,
  getOverdueReasons,
} from './governance-status.js';

const RECORD_PROPERTY_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_PROPERTY_KEY = 'regulated-handoff-context.capture.v1';

export function getPropertyValue(issue, propertyKey) {
  // Jira's issue-search response can expose requested properties as direct
  // values or inside a properties container.
  const properties = issue?.properties;

  if (!properties) {
    return null;
  }

  const property =
    properties[propertyKey] ??
    properties.properties?.[propertyKey] ??
    null;

  if (
    property &&
    typeof property === 'object' &&
    Object.prototype.hasOwnProperty.call(property, 'value')
  ) {
    return property.value ?? null;
  }

  if (typeof property === 'string') {
    try {
      return JSON.parse(property);
    } catch {
      // Preserve ordinary string values if the property is not JSON.
    }
  }

  return property;
}

export function buildDashboard(issues, now = Date.now()) {
  const entries = issues.map((issue) => {
    const record = getPropertyValue(issue, RECORD_PROPERTY_KEY);
    const captureRequest = getPropertyValue(issue, CAPTURE_PROPERTY_KEY);
    const lifecycleStatus = getLifecycleStatus(record, captureRequest);
    const overdueReasons = getOverdueReasons(record, captureRequest, now);
    const isExpertRecord = record?.recordType === 'expert-handover';
    const hasConfluencePage = Boolean(record?.confluence?.pageId);
    const currentVersion = Number(record?.version || 1);
    const synchronizedVersion = Number(
      record?.confluence?.lastSynchronizedRecordVersion || 0
    );
    const synchronizationPending =
      isExpertRecord &&
      hasConfluencePage &&
      (
        record.confluence?.syncStatus !== 'synced' ||
        synchronizedVersion !== currentVersion
      );
    const revisionAwaitingReview =
      isExpertRecord &&
      Boolean(record.lastRevisedAt) &&
      (
        record.reviewStatus === 'pending-human-review' ||
        !record.reviewStatus
      );
    const hasOutstandingKnowledge =
      isExpertRecord &&
      typeof record.sections?.outstandingKnowledge === 'string' &&
      record.sections.outstandingKnowledge.trim().length > 0;

    return {
      issueKey: issue.key,
      issueId: issue.id,
      summary: issue.fields?.summary || 'Untitled issue',
      jiraStatus: issue.fields?.status?.name || 'Unknown',
      updatedAt: issue.fields?.updated || null,
      labels: Array.isArray(issue.fields?.labels)
        ? issue.fields.labels.filter((label) => typeof label === 'string')
        : [],
      record,
      captureRequest,
      lifecycleStatus,
      overdueReasons,
      isExpertRecord,
      hasConfluencePage,
      synchronizationPending,
      revisionAwaitingReview,
      hasOutstandingKnowledge,
    };
  });

  const expertRecords = entries.filter((entry) => entry.isExpertRecord);
  const pendingCaptures = entries.filter(
    (entry) => entry.captureRequest?.status === 'pending' && !entry.record
  );
  const awaitingReview = expertRecords.filter(
    (entry) =>
      entry.record.reviewStatus === 'pending-human-review' ||
      !entry.record.reviewStatus
  );
  const changesRequested = expertRecords.filter(
    (entry) => entry.record.reviewStatus === 'changes-requested'
  );
  const revisionsAwaitingReview = expertRecords.filter(
    (entry) => entry.revisionAwaitingReview
  );
  const synchronizationPending = expertRecords.filter(
    (entry) => entry.synchronizationPending
  );
  const synchronized = expertRecords.filter(
    (entry) =>
      entry.hasConfluencePage &&
      entry.record.confluence?.syncStatus === 'synced' &&
      Number(entry.record.confluence?.lastSynchronizedRecordVersion || 0) ===
        Number(entry.record.version || 1)
  );
  const overdue = entries.filter((entry) => entry.overdueReasons.length > 0);
  const knowledgeGaps = expertRecords.filter(
    (entry) => entry.hasOutstandingKnowledge
  );

  const recentEvents = [];
  for (const entry of entries) {
    const recordEvents = Array.isArray(entry.record?.audit)
      ? entry.record.audit
      : [];
    const captureEvents = Array.isArray(entry.captureRequest?.audit)
      ? entry.captureRequest.audit
      : [];

    for (const event of [...recordEvents, ...captureEvents]) {
      if (!event?.timestamp) continue;

      recentEvents.push({
        issueKey: entry.issueKey,
        event: event.event || 'Lifecycle event',
        actor: event.actor || 'Unknown actor',
        timestamp: event.timestamp,
      });
    }
  }

  recentEvents.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  return {
    entries,
    metrics: {
      issuesScanned: entries.length,
      handoverRecords: entries.filter((entry) => Boolean(entry.record)).length,
      pendingCaptures: pendingCaptures.length,
      awaitingReview: awaitingReview.length,
      changesRequested: changesRequested.length,
      revisionsAwaitingReview: revisionsAwaitingReview.length,
      synchronizationPending: synchronizationPending.length,
      synchronized: synchronized.length,
      overdue: overdue.length,
      knowledgeGaps: knowledgeGaps.length,
    },
    attentionItems: entries
      .filter(
        (entry) =>
          entry.overdueReasons.length > 0 ||
          entry.lifecycleStatus === 'Changes requested' ||
          entry.lifecycleStatus === 'Confluence sync pending' ||
          entry.lifecycleStatus === 'Awaiting review' ||
          entry.lifecycleStatus === 'Revision awaiting review' ||
          entry.lifecycleStatus === 'Capture pending'
      )
      .sort((a, b) => b.overdueReasons.length - a.overdueReasons.length)
      .slice(0, 20),
    recentEvents: recentEvents.slice(0, 10),
  };
}
