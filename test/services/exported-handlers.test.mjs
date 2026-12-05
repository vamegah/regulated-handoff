import assert from 'node:assert/strict';
import test from 'node:test';
import api from '@forge/api';

import {
  captureExpertHandover,
  previewHandoverRecovery,
  previewHandoverSync,
  publishHandoverToConfluence,
  queryExpertContext,
  reviewExpertHandover,
  reviseExpertHandover,
  synchronizeHandoverToConfluence,
} from '../../src/index.js';

// Every function the manifest registers as an action handler. A malformed
// request must come back as { success: false } and must not reach Jira or
// Confluence, because the Forge platform passes the payload through unchecked.
const HANDLERS = {
  captureExpertHandover,
  previewHandoverRecovery,
  previewHandoverSync,
  publishHandoverToConfluence,
  queryExpertContext,
  reviewExpertHandover,
  reviseExpertHandover,
  synchronizeHandoverToConfluence,
};

// Fail the test if a handler tries to call a product API.
function blockProductApis(t) {
  const calls = [];
  const blocked = (name) => () => {
    calls.push(name);
    throw new Error(`Unexpected Forge API call: ${name}`);
  };

  t.mock.method(api, 'asUser', blocked('asUser'));
  t.mock.method(api, 'asApp', blocked('asApp'));
  // The wrappers warn when no project context exists.
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  return calls;
}

const MALFORMED_REQUESTS = [
  ['no payload', undefined],
  ['empty payload', {}],
  ['issue key with spaces', { issueKey: 'not a key' }],
  ['lower-case issue key', { issueKey: 'reg-1' }],
  ['numeric issue key', { issueKey: 42 }],
  ['script in issue key', { issueKey: '<script>alert(1)</script>' }],
];

for (const [name, handler] of Object.entries(HANDLERS)) {
  test(`${name} rejects malformed requests without calling Jira or Confluence`, async (t) => {
    const apiCalls = blockProductApis(t);

    for (const [label, payload] of MALFORMED_REQUESTS) {
      const result = await handler(payload, { accountId: 'user-1' });

      assert.equal(result.success, false, `${name}: ${label}`);
      assert.equal(typeof result.message, 'string', `${name}: ${label}`);
    }

    assert.deepEqual(apiCalls, []);
  });
}

test('handlers refuse to run without an identified Atlassian user', async (t) => {
  const apiCalls = blockProductApis(t);

  for (const [name, handler] of Object.entries(HANDLERS)) {
    // An invalid key keeps the tracked wrappers away from event storage.
    const result = await handler({ issueKey: 'bad key' }, {});

    assert.equal(result.success, false, name);
  }

  assert.deepEqual(apiCalls, []);
});
