// Saves a person's manual interview-profile choice on one issue.
//
// The choice is an issue property, so it travels with the issue and the Rovo
// agent reads it through queryExpertContext. Choosing "Automatic" removes the
// property. The caller's own Jira permissions apply: the panel passes the
// user's requestJira, so someone who cannot edit the issue cannot change it.
import { buildProfileChoice, PROFILE_CHOICE_KEY } from '../domain/interview-profiles.js';
import { deleteIssueProperty, writeIssueProperty } from './jira-issue-properties.js';

const ERROR_LABEL = 'the interview profile choice';

export async function saveProfileChoice({
  requestJira,
  issueKey,
  accountId,
  profileId,
  now = new Date().toISOString(),
}) {
  // Throws for an unknown profile before anything is written.
  const choice = buildProfileChoice({ profileId, accountId, now });

  if (!choice) {
    await deleteIssueProperty(requestJira, issueKey, PROFILE_CHOICE_KEY, { errorLabel: ERROR_LABEL });
    return { choice: null };
  }

  await writeIssueProperty(requestJira, issueKey, PROFILE_CHOICE_KEY, choice, { errorLabel: ERROR_LABEL });
  return { choice };
}
