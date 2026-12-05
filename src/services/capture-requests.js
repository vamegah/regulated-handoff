import { buildCaptureRequest, TRIGGER_MANUAL_PANEL } from '../domain/capture-request.js';
import { readIssueProperty, writeIssueProperty } from './jira-issue-properties.js';

const EXISTING_RECORD_TYPES = ['expert-handover', 'expert-handover-draft'];

// Starts the expert interview from the issue panel when the Jira workflow has
// no "Handover" status. The request is written with the viewing user's own
// permissions (requestJira from @forge/bridge), so Jira enforces access.
//
// It never overwrites an existing record, draft, or pending request. Jira
// issue properties have no "create only if missing" write, so the property is
// re-read after writing. If another writer won the race, the stored request is
// returned and the caller shows that one.
export async function startManualCaptureRequest({
  requestJira,
  issueKey,
  issueId,
  accountId,
  requestedAt,
  recordPropertyKey,
  capturePropertyKey,
}) {
  if (!issueKey || !issueId) {
    throw new Error('The Jira issue could not be identified.');
  }

  const record = await readIssueProperty(requestJira, issueKey, recordPropertyKey);

  if (record) {
    return {
      started: false,
      reason: EXISTING_RECORD_TYPES.includes(record.recordType)
        ? 'existing-record'
        : 'unknown-record',
    };
  }

  const existingRequest = await readIssueProperty(
    requestJira,
    issueKey,
    capturePropertyKey
  );

  if (existingRequest) {
    return { started: false, reason: 'existing-request', request: existingRequest };
  }

  const request = buildCaptureRequest({
    issueKey,
    issueId,
    actor: accountId,
    requestedAt,
    trigger: TRIGGER_MANUAL_PANEL,
  });

  await writeIssueProperty(requestJira, issueKey, capturePropertyKey, request, {
    errorLabel: 'handover interview request',
  });

  const stored = await readIssueProperty(requestJira, issueKey, capturePropertyKey);

  if (!stored) {
    throw new Error(
      'The interview request was sent to Jira but could not be confirmed. Reload the panel and try again.'
    );
  }

  return { started: true, request: stored };
}
