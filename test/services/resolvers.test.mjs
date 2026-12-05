import assert from 'node:assert/strict';
import test from 'node:test';
import api from '@forge/api';
import { kvs } from '@forge/kvs';

import { handler } from '../../src/resolvers/index.js';

// Call the resolver the way the Forge runtime does. The runtime reads the
// caller's account ID from the second argument (principal), not from the
// event context.
function call(functionKey, { payload = {}, context = {}, accountId } = {}) {
  return handler(
    { call: { functionKey, payload }, context },
    { principal: accountId ? { accountId } : undefined }
  );
}

const signedIn = { accountId: 'viewer-1' };

function permissionResponse({ ok = true, status = 200, canBrowse = true } = {}) {
  return {
    ok,
    status,
    async json() {
      return { permissions: { BROWSE_PROJECTS: { havePermission: canBrowse } } };
    },
  };
}

// Stub the Jira permission check made as the invoking user.
function stubPermission(t, response) {
  const requests = [];
  t.mock.method(api, 'asUser', () => ({
    requestJira: async (path) => {
      // Forge's route` helper returns an object; the URL is in .value.
      requests.push(String(path.value ?? path));
      return response;
    },
  }));
  t.mock.method(console, 'error', () => {});
  return requests;
}

// Stub the KVS query builder used by the event journal.
function stubEventStore(t, { results = [], nextCursor } = {}) {
  const state = { limit: null, cursor: null, prefix: null };
  const builder = {
    where(_field, condition) { state.prefix = condition; return builder; },
    limit(value) { state.limit = value; return builder; },
    cursor(value) { state.cursor = value; return builder; },
    async getMany() { return { results, nextCursor }; },
  };

  t.mock.method(kvs, 'query', () => builder);
  return state;
}

test('the resolver registers its functions', async () => {
  const result = await call('getText');
  assert.equal(result, 'Hello, world!');
});

test('event feed requires an identified user', async (t) => {
  const requests = stubPermission(t, permissionResponse());
  const result = await call('getProjectOperationalEvents', {
    payload: { projectKey: 'REG' },
  });

  assert.equal(result.success, false);
  assert.deepEqual(result.events, []);
  assert.match(result.message, /invoking Atlassian user/);
  assert.equal(requests.length, 0);
});

test('event feed rejects project keys that are missing or malformed', async (t) => {
  const requests = stubPermission(t, permissionResponse());

  for (const projectKey of [undefined, '', 'reg', 'REG KEY', 'REG;DROP', 42]) {
    const result = await call('getProjectOperationalEvents', {
      payload: { projectKey },
      ...signedIn,
    });

    assert.equal(result.success, false, String(projectKey));
    assert.match(result.message, /project context is unavailable/);
  }

  assert.equal(requests.length, 0);
});

test('event feed denies users who cannot browse the project', async (t) => {
  stubPermission(t, permissionResponse({ canBrowse: false }));
  const store = stubEventStore(t, { results: [{ value: { id: 'secret' } }] });

  const result = await call('getProjectOperationalEvents', {
    payload: { projectKey: 'REG' },
    ...signedIn,
  });

  assert.equal(result.success, false);
  assert.deepEqual(result.events, []);
  assert.match(result.message, /do not have permission/);
  assert.equal(store.prefix, null);
});

test('event feed reports a failed permission check instead of reading events', async (t) => {
  stubPermission(t, permissionResponse({ ok: false, status: 503 }));
  const store = stubEventStore(t);

  const result = await call('getProjectOperationalEvents', {
    payload: { projectKey: 'REG' },
    ...signedIn,
  });

  assert.equal(result.success, false);
  assert.match(result.message, /Unable to verify project access\. HTTP 503/);
  assert.equal(store.prefix, null);
});

test('event feed checks permission for the project it then reads', async (t) => {
  const requests = stubPermission(t, permissionResponse());
  stubEventStore(t, { results: [{ value: { id: 'event-1' } }] });

  const result = await call('getProjectOperationalEvents', {
    payload: { projectKey: 'REG' },
    ...signedIn,
  });

  assert.equal(result.projectKey, 'REG');
  assert.deepEqual(result.events, [{ id: 'event-1' }]);
  assert.match(requests[0], /projectKey=REG&permissions=BROWSE_PROJECTS/);
});

test('the project from the Jira context wins over a client-supplied key', async (t) => {
  const requests = stubPermission(t, permissionResponse());
  stubEventStore(t);

  const result = await call('getProjectOperationalEvents', {
    payload: { projectKey: 'OTHER' },
    context: { extension: { project: { key: 'REG' } } },
    ...signedIn,
  });

  assert.equal(result.projectKey, 'REG');
  assert.match(requests[0], /projectKey=REG/);
});

test('event feed clamps the page size and passes the cursor through', async (t) => {
  stubPermission(t, permissionResponse());
  const store = stubEventStore(t, { nextCursor: 'next-page' });

  const big = await call('getProjectOperationalEvents', {
    payload: { projectKey: 'REG', limit: 5000, cursor: 'abc' },
    ...signedIn,
  });
  assert.equal(store.limit, 100);
  assert.equal(store.cursor, 'abc');
  assert.equal(big.hasMore, true);
  assert.equal(big.nextCursor, 'next-page');

  await call('getProjectOperationalEvents', {
    payload: { projectKey: 'REG', limit: 0 },
    ...signedIn,
  });
  assert.equal(store.limit, 1);

  await call('getProjectOperationalEvents', {
    payload: { projectKey: 'REG', limit: 'many', cursor: 7 },
    ...signedIn,
  });
  assert.equal(store.limit, 25);
  assert.equal(store.cursor, 'abc', 'a non-string cursor must be ignored');
});
