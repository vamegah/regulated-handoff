import assert from 'node:assert/strict';
import test from 'node:test';

import { startManualCaptureRequest } from '../../src/services/capture-requests.js';

const RECORD_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_KEY = 'regulated-handoff-context.capture.v1';
const requestedAt = '2026-12-04T12:00:00.000Z';

function response(body = null, { ok = true, status = 200 } = {}) {
  return { ok, status, async json() { return body; } };
}

// A fake Jira that stores issue properties in memory.
function createJira({ properties = {}, writeStatus = 204, hideWrites = false } = {}) {
  const store = new Map(Object.entries(properties));
  const calls = [];

  async function requestJira(path, options = {}) {
    calls.push({ path, method: options.method ?? 'GET' });
    const propertyKey = path.split('/').at(-1);

    if (options.method === 'PUT') {
      const ok = writeStatus >= 200 && writeStatus < 300;
      if (ok && !hideWrites) store.set(propertyKey, JSON.parse(options.body));
      return response(null, { ok, status: writeStatus });
    }

    if (!store.has(propertyKey)) return response(null, { ok: false, status: 404 });
    return response({ value: store.get(propertyKey) });
  }

  return { requestJira, store, calls };
}

function start(jira, overrides = {}) {
  return startManualCaptureRequest({
    requestJira: jira.requestJira,
    issueKey: 'REG-9',
    issueId: '900',
    accountId: 'expert-1',
    requestedAt,
    recordPropertyKey: RECORD_KEY,
    capturePropertyKey: CAPTURE_KEY,
    ...overrides,
  });
}

test('manual start writes one pending request when the issue has nothing stored', async () => {
  const jira = createJira();
  const result = await start(jira);

  assert.equal(result.started, true);
  assert.equal(result.request.trigger, 'manual-issue-panel');
  assert.equal(result.request.status, 'pending');
  assert.equal(result.request.requestedBy, 'expert-1');
  assert.equal(jira.store.has(RECORD_KEY), false);
  assert.equal(jira.calls.filter((call) => call.method === 'PUT').length, 1);
});

test('manual start never overwrites an existing record, draft, or unknown record', async (t) => {
  for (const [recordType, reason] of [
    ['expert-handover', 'existing-record'],
    ['expert-handover-draft', 'existing-record'],
    ['something-else', 'unknown-record'],
  ]) {
    await t.test(recordType, async () => {
      const jira = createJira({ properties: { [RECORD_KEY]: { recordType } } });
      const result = await start(jira);

      assert.equal(result.started, false);
      assert.equal(result.reason, reason);
      assert.equal(jira.calls.some((call) => call.method === 'PUT'), false);
    });
  }
});

test('manual start keeps a request that already exists', async () => {
  const existing = { recordType: 'expert-handover-capture-request', status: 'pending' };
  const jira = createJira({ properties: { [CAPTURE_KEY]: existing } });
  const result = await start(jira);

  assert.equal(result.started, false);
  assert.equal(result.reason, 'existing-request');
  assert.equal(result.request, existing);
  assert.equal(jira.calls.some((call) => call.method === 'PUT'), false);
});

test('manual start reports a rejected Jira write without storing anything', async () => {
  const jira = createJira({ writeStatus: 403 });

  await assert.rejects(() => start(jira), /Unable to save handover interview request \(403\)/);
  assert.equal(jira.store.has(CAPTURE_KEY), false);
});

test('manual start fails when the written request cannot be read back', async () => {
  const jira = createJira({ hideWrites: true });

  await assert.rejects(() => start(jira), /could not be confirmed/);
});

test('manual start requires an issue key and ID', async () => {
  const jira = createJira();

  await assert.rejects(() => start(jira, { issueId: '' }), /could not be identified/);
  assert.equal(jira.calls.length, 0);
});

test('manual start does not hide Jira read failures', async () => {
  const jira = {
    calls: [],
    requestJira: async () => response(null, { ok: false, status: 500 }),
  };

  await assert.rejects(() => start(jira), /Unable to retrieve Jira property/);
});
