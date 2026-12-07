export function appendUniqueOperationalEvents(currentEvents, nextEvents) {
  const existingIds = new Set(
    currentEvents.map((event) => event.eventId)
  );

  return [
    ...currentEvents,
    ...nextEvents.filter((event) => !existingIds.has(event.eventId)),
  ];
}

export function getIncompleteScanMessage(issuesScanned) {
  return `This project has more issues than the dashboard scanned in this refresh. Metrics below represent the ${issuesScanned} most recently updated visible issues, not the entire project.`;
}

export function getDashboardLoadErrorMessage(error) {
  return error?.message || 'Unable to load project handover information.';
}

export function getOperationalEventFailureState(error) {
  return {
    events: [],
    hasMore: false,
    cursor: null,
    retrievedAt: null,
    error: error?.message || 'Unable to retrieve operational events.',
  };
}

// Status-tag colour for each lifecycle state on the governance page.
// Values are UI Kit Lozenge appearances. The states come from
// getLifecycleStatus in governance-status.js; an unknown state is neutral.
const LIFECYCLE_APPEARANCES = {
  'No handover': 'default',
  'Capture pending': 'moved',
  Draft: 'new',
  'Awaiting review': 'inprogress',
  'Revision awaiting review': 'inprogress',
  'Changes requested': 'removed',
  'Confluence sync pending': 'moved',
  'Reviewed - not linked': 'success',
  Synchronized: 'success',
  'Needs inspection': 'removed',
  'Unknown record': 'removed',
};

export function getLifecycleAppearance(lifecycleStatus) {
  return LIFECYCLE_APPEARANCES[lifecycleStatus] ?? 'default';
}
