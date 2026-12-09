// Small bridge adapter for Jira issue properties. The request function is
// injected so panel read/write behavior can be tested without Forge context.
export async function readIssueProperty(requestJira, issueKey, propertyKey) {
  const response = await requestJira(
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/properties/${propertyKey}`,
    {
      headers: { Accept: 'application/json' },
    }
  );

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(
      `Unable to retrieve Jira property ${propertyKey} (${response.status}).`
    );
  }

  const result = await response.json();
  return result?.value ?? null;
}

export async function writeIssueProperty(
  requestJira,
  issueKey,
  propertyKey,
  value,
  { errorLabel = 'handover record' } = {}
) {
  const response = await requestJira(
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/properties/${propertyKey}`,
    {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(value),
    }
  );

  if (!response.ok) {
    throw new Error(
      `Unable to save ${errorLabel} (${response.status}). Check your Jira permissions.`
    );
  }

  return { saved: true };
}

// Remove one issue property. A property that is already gone counts as
// removed, so a retry after a timeout does not fail.
export async function deleteIssueProperty(
  requestJira,
  issueKey,
  propertyKey,
  { errorLabel = 'handover record' } = {}
) {
  const response = await requestJira(
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/properties/${propertyKey}`,
    {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    }
  );

  if (response.status === 404) {
    return { deleted: false };
  }

  if (!response.ok) {
    throw new Error(
      `Unable to remove ${errorLabel} (${response.status}). Check your Jira permissions.`
    );
  }

  return { deleted: true };
}
