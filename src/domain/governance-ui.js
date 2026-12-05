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
