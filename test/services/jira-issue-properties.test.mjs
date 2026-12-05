import assert from 'node:assert/strict';
import test from 'node:test';

import {
  readIssueProperty,
  writeIssueProperty,
} from '../../src/services/jira-issue-properties.js';

function response(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() { return body; },
  };
}

test('readIssueProperty returns null when Jira reports a missing property', async () => {
  const value = await readIssueProperty(
    async () => response(null, { ok: false, status: 404 }),
    'REG-1',
    'handover.record'
  );

  assert.equal(value, null);
});

test('readIssueProperty requests the encoded issue property and returns its value', async () => {
  let request;
  const record = { recordType: 'draft', sections: { rationale: 'Reason' } };
  const value = await readIssueProperty(
    async (path, options) => {
      request = { path, options };
      return response({ key: 'handover.record', value: record });
    },
    'REG/1',
    'handover.record'
  );

  assert.equal(request.path, '/rest/api/3/issue/REG%2F1/properties/handover.record');
  assert.deepEqual(request.options, { headers: { Accept: 'application/json' } });
  assert.equal(value, record);
});

test('readIssueProperty reports Jira errors', async () => {
  await assert.rejects(
    () => readIssueProperty(
      async () => response(null, { ok: false, status: 403 }),
      'REG-1',
      'handover.record'
    ),
    /Unable to retrieve Jira property handover\.record \(403\)/
  );
});

test('writeIssueProperty sends the JSON property and reports success', async () => {
  let request;
  const record = { recordType: 'draft', sections: { rationale: 'Reason' } };
  const result = await writeIssueProperty(
    async (path, options) => {
      request = { path, options };
      return response(null, { status: 204 });
    },
    'REG-1',
    'handover.record',
    record
  );

  assert.equal(request.path, '/rest/api/3/issue/REG-1/properties/handover.record');
  assert.equal(request.options.method, 'PUT');
  assert.deepEqual(request.options.headers, {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  });
  assert.deepEqual(JSON.parse(request.options.body), record);
  assert.deepEqual(result, { saved: true });
});

test('writeIssueProperty reports permission failures using the supplied label', async () => {
  await assert.rejects(
    () => writeIssueProperty(
      async () => response(null, { ok: false, status: 403 }),
      'REG-1',
      'handover.record',
      { recordType: 'draft' },
      { errorLabel: 'handover draft' }
    ),
    /Unable to save handover draft \(403\)\. Check your Jira permissions\./
  );
});
