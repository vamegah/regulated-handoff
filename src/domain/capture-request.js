// Builds the pending capture request stored in a Jira issue property.
//
// Both entry points use this one builder so the stored shape never differs:
//   - the Jira status trigger (`jira-status-transition`), and
//   - the "Start handover interview" button in the issue panel
//     (`manual-issue-panel`).
//
// A capture request is only a reminder that an interview is needed. It holds
// no expert statements and no evidence.

export const CAPTURE_REQUEST_RECORD_TYPE = 'expert-handover-capture-request';
export const TRIGGER_STATUS_TRANSITION = 'jira-status-transition';
export const TRIGGER_MANUAL_PANEL = 'manual-issue-panel';

const KNOWN_TRIGGERS = [TRIGGER_STATUS_TRANSITION, TRIGGER_MANUAL_PANEL];

export function buildCaptureRequest({
  issueKey,
  issueId,
  actor,
  requestedAt,
  trigger = TRIGGER_STATUS_TRANSITION,
  targetStatus = null,
}) {
  if (!issueKey || !issueId) {
    throw new Error('A capture request needs a Jira issue key and ID.');
  }

  if (!KNOWN_TRIGGERS.includes(trigger)) {
    throw new Error(`Unknown capture request trigger: ${trigger}`);
  }

  const isManual = trigger === TRIGGER_MANUAL_PANEL;

  return {
    schemaVersion: 1,
    recordType: CAPTURE_REQUEST_RECORD_TYPE,
    issueId: String(issueId),
    issueKey,
    status: 'pending',
    trigger,
    targetStatus: isManual ? null : targetStatus,
    requestedAt,
    requestedBy: actor ?? null,
    verificationStatus: 'not-started',
    audit: [
      {
        event: 'CAPTURE_REQUEST_CREATED',
        actor: actor ?? null,
        timestamp: requestedAt,
      },
    ],
    instructions: isManual
      ? 'A user started the expert interview from the issue panel. No expert statements or verification evidence have been collected yet.'
      : 'An expert interview is required. No expert statements or verification evidence have been collected yet.',
  };
}
