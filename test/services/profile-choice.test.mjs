import assert from 'node:assert/strict';
import test from 'node:test';
import { PROFILE_CHOICE_KEY } from '../../src/domain/interview-profiles.js';
import { saveProfileChoice } from '../../src/services/profile-choice.js';
import { deleteIssueProperty } from '../../src/services/jira-issue-properties.js';

function jira(status = 200) {
  const calls = [];
  return {
    calls,
    async requestJira(path, options) {
      calls.push({ path, options });
      return { ok: status >= 200 && status < 300, status, async json() { return null; } };
    },
  };
}

const NOW = '2026-12-08T10:00:00.000Z';

test('choosing a profile writes the choice as the user and returns it', async () => {
  const fake = jira();
  const result = await saveProfileChoice({ requestJira: fake.requestJira, issueKey: 'CLSD-7', accountId: 'u1', profileId: 'iso-14971', now: NOW });
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].path, `/rest/api/3/issue/CLSD-7/properties/${PROFILE_CHOICE_KEY}`);
  assert.equal(fake.calls[0].options.method, 'PUT');
  assert.deepEqual(JSON.parse(fake.calls[0].options.body), { recordType: 'interview-profile-choice', profileId: 'iso-14971', setBy: 'u1', setAt: NOW });
  assert.deepEqual(result.choice, JSON.parse(fake.calls[0].options.body));
});

test('choosing automatic removes the stored choice', async () => {
  const fake = jira(204);
  const result = await saveProfileChoice({ requestJira: fake.requestJira, issueKey: 'CLSD-7', accountId: 'u1', profileId: 'auto', now: NOW });
  assert.equal(fake.calls[0].options.method, 'DELETE');
  assert.equal(result.choice, null);
});

test('an unknown profile is refused before anything is sent', async () => {
  const fake = jira();
  await assert.rejects(
    () => saveProfileChoice({ requestJira: fake.requestJira, issueKey: 'CLSD-7', accountId: 'u1', profileId: 'iso-99999', now: NOW }),
    /listed interview profiles/
  );
  assert.equal(fake.calls.length, 0);
});

test('a failed write says the user may lack permission', async () => {
  const fake = jira(403);
  await assert.rejects(
    () => saveProfileChoice({ requestJira: fake.requestJira, issueKey: 'CLSD-7', accountId: 'u1', profileId: 'standard', now: NOW }),
    /Unable to save the interview profile choice \(403\)\. Check your Jira permissions\./
  );
});

test('removing a choice that is already gone is not an error, other failures are', async () => {
  const gone = await deleteIssueProperty(jira(404).requestJira, 'CLSD-7', PROFILE_CHOICE_KEY);
  assert.deepEqual(gone, { deleted: false });
  const removed = await deleteIssueProperty(jira(204).requestJira, 'CLSD-7', PROFILE_CHOICE_KEY);
  assert.deepEqual(removed, { deleted: true });
  await assert.rejects(
    () => deleteIssueProperty(jira(500).requestJira, 'CLSD-7', PROFILE_CHOICE_KEY, { errorLabel: 'the choice' }),
    /Unable to remove the choice \(500\)\. Check your Jira permissions\./
  );
});
