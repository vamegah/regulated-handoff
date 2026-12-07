const RECORD_PROPERTY_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_PROPERTY_KEY = 'regulated-handoff-context.capture.v1';

export const ISSUE_SEARCH_PAGE_SIZE = 100;
export const ISSUE_SEARCH_MAX_PAGES = 10;

// Search a bounded number of issues so a large project cannot make one
// dashboard refresh unbounded. The caller supplies Forge's requestJira.
export async function searchProjectIssues(projectKey, requestJira) {
  if (
    typeof projectKey !== 'string' ||
    !/^[A-Z][A-Z0-9_]*$/.test(projectKey)
  ) {
    throw new Error('A valid Jira project key is required.');
  }

  if (typeof requestJira !== 'function') {
    throw new Error('A Jira request function is required.');
  }

  const allIssues = [];
  let nextPageToken = null;
  let pagesFetched = 0;

  while (pagesFetched < ISSUE_SEARCH_MAX_PAGES) {
    const requestBody = {
      jql: `project = "${projectKey}" ORDER BY updated DESC`,
      maxResults: ISSUE_SEARCH_PAGE_SIZE,
      fields: [
        'summary',
        'status',
        'updated',
        // Labels name the compliance standard shown on the dashboard.
        'labels',
      ],
      properties: [
        RECORD_PROPERTY_KEY,
        CAPTURE_PROPERTY_KEY,
      ],
    };

    if (nextPageToken) {
      requestBody.nextPageToken = nextPageToken;
    }

    const response = await requestJira(
      '/rest/api/3/search/jql',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      }
    );

    if (!response.ok) {
      const details = await response.text();

      throw new Error(
        `Jira issue search failed (HTTP ${response.status}). ${details}`
      );
    }

    const result = await response.json();

    allIssues.push(
      ...(Array.isArray(result.issues) ? result.issues : [])
    );

    pagesFetched += 1;

    if (result.isLast === true || !result.nextPageToken) {
      return {
        issues: allIssues,
        complete: true,
        pagesFetched,
      };
    }

    nextPageToken = result.nextPageToken;
  }

  return {
    issues: allIssues,
    complete: false,
    pagesFetched,
  };
}
