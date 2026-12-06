// Default URL builder for browser code, where Forge's server-side `route`
// helper is not available. It percent-encodes every inserted value.
function encodedPath(strings, ...values) {
  return strings.reduce(
    (result, part, index) =>
      result + part + (index < values.length ? encodeURIComponent(values[index]) : ''),
    ''
  );
}

// Reads only the two Jira fields that decide how the interview is tailored:
// the issue type name and the labels. Everything else on the issue stays
// unread, so a prompt-injected description or comment cannot reach the
// profile logic.
//
// `requestJira` and `routeBuilder` are injected by the caller. In Forge the
// caller passes api.asUser().requestJira, so Jira applies the invoking
// user's permissions.
export async function readIssueClassification(
  issueKey,
  { requestJira, routeBuilder = encodedPath }
) {
  const response = await requestJira(
    routeBuilder`/rest/api/3/issue/${issueKey}?fields=issuetype,labels`,
    {
      headers: { Accept: 'application/json' },
    }
  );

  if (!response.ok) {
    const error = new Error(
      `Unable to read issue type and labels. HTTP ${response.status}.`
    );
    // Callers use the status to tell "issue not found" (404) apart from
    // other failures.
    error.status = response.status;
    throw error;
  }

  const issue = await response.json();
  const labels = issue?.fields?.labels;

  return {
    issueTypeName: String(issue?.fields?.issuetype?.name ?? ''),
    labels: Array.isArray(labels)
      ? labels.filter((label) => typeof label === 'string')
      : [],
  };
}
