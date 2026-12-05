export const HANDOVER_STATUS_NAME = 'Handover';

// Jira emits issue-updated events for many kinds of edits. Only a status
// change whose destination is Handover should create a capture request.
export function isHandoverTransition(event) {
  const changes = event?.changelog?.items;

  if (!Array.isArray(changes)) {
    return false;
  }

  return changes.some((change) => {
    const field = String(change?.field ?? '').trim().toLowerCase();
    const fieldId = String(change?.fieldId ?? '').trim().toLowerCase();
    const isStatusField = field === 'status' || fieldId === 'status';
    const destination = String(change?.toString ?? '').trim().toLowerCase();

    return isStatusField && destination === HANDOVER_STATUS_NAME.toLowerCase();
  });
}

export function getProjectKeyFromIssueKey(issueKey) {
  const match = String(issueKey ?? '').match(/^([A-Z][A-Z0-9_]*)-\d+$/);
  return match ? match[1] : null;
}
