import assert from 'node:assert/strict';
import test from 'node:test';
import api from '@forge/api';

import {
  previewHandoverRecovery,
  previewHandoverSync,
  queryExpertContext,
} from '../../src/index.js';

// These tests run the action handlers with no injected readers, so the
// default Forge adapters in src/index.js run. Every other test injects its
// own readers, which left two properties of the defaults untested:
//   1. product calls go through api.asUser(), so Jira and Confluence apply
//      the invoking user's permissions, and never through api.asApp();
//   2. a failed read is an error, never "no record yet". Treating it as
//      missing would let a capture write over data the user cannot see.

const RECORD_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_KEY = 'regulated-handoff-context.capture.v1';
const PROFILE_KEY = 'regulated-handoff-context.profile.v1';
const rovoContext = { principal: { accountId: 'expert-1' } };
const quietLogger = { error() {}, warn() {}, log() {} };

function response({ status = 200, body = null, text = '' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
    async text() { return text; },
  };
}

// Stub Forge's api object. `routes` maps a URL fragment to a response.
// Unknown URLs fail the test, so an unexpected call is visible.
function stubForge(t, routes) {
  const calls = [];

  const handle = (product) => async (path) => {
    // Forge's route helper returns an object; the URL is in .value.
    const url = String(path?.value ?? path);
    calls.push({ product, url });

    const match = Object.keys(routes).find((fragment) => url.includes(fragment));
    if (!match) throw new Error(`Unexpected ${product} call: ${url}`);
    return routes[match];
  };

  t.mock.method(api, 'asUser', () => ({
    requestJira: handle('jira'),
    requestConfluence: handle('confluence'),
  }));
  t.mock.method(api, 'asApp', () => {
    throw new Error('Handlers must not call product APIs as the app');
  });
  // The default reader logs Jira failures to console.error.
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));

  return { calls, errors };
}

test('the default reader fetches the properties, the issue fields and the profile choice as the user', async (t) => {
  const forge = stubForge(t, {
    [`/properties/${RECORD_KEY}`]: response({ status: 404 }),
    [`/properties/${CAPTURE_KEY}`]: response({ status: 404 }),
    [`/properties/${PROFILE_KEY}`]: response({ status: 404 }),
    '?fields=issuetype,labels': response({
      body: { fields: { issuetype: { name: 'Hazard' }, labels: ['ISO', '14971'] } },
    }),
  });

  const result = await queryExpertContext({ issueKey: 'CLSD-7' }, rovoContext, { logger: quietLogger });

  assert.equal(result.success, true);
  assert.equal(result.hasHandover, false);
  assert.equal(result.interviewProfile.profileId, 'iso-14971');
  assert.deepEqual(forge.calls.map((call) => call.url), [
    `/rest/api/3/issue/CLSD-7/properties/${RECORD_KEY}`,
    `/rest/api/3/issue/CLSD-7/properties/${CAPTURE_KEY}`,
    '/rest/api/3/issue/CLSD-7?fields=issuetype,labels',
    `/rest/api/3/issue/CLSD-7/properties/${PROFILE_KEY}`,
  ]);
  assert.ok(forge.calls.every((call) => call.product === 'jira'));
});

test('the default reader returns the stored property value', async (t) => {
  const record = { recordType: 'expert-handover', version: 2, sections: {} };
  const forge = stubForge(t, {
    [`/properties/${RECORD_KEY}`]: response({ body: { key: RECORD_KEY, value: record } }),
    [`/properties/${CAPTURE_KEY}`]: response({ status: 404 }),
  });

  const result = await queryExpertContext({ issueKey: 'CLSD-6' }, rovoContext, { logger: quietLogger });

  assert.equal(result.hasHandover, true);
  assert.deepEqual(result.handover, record);
  // No interview profile is needed, so the issue fields are not read.
  assert.equal(forge.calls.some((call) => call.url.includes('?fields=')), false);
});

test('a property response without a value is treated as missing', async (t) => {
  stubForge(t, {
    [`/properties/${RECORD_KEY}`]: response({ body: { key: RECORD_KEY } }),
    [`/properties/${CAPTURE_KEY}`]: response({ status: 404 }),
    '?fields=': response({ body: { fields: {} } }),
  });

  const result = await queryExpertContext({ issueKey: 'CLSD-7' }, rovoContext, { logger: quietLogger });

  assert.equal(result.success, true);
  assert.equal(result.hasHandover, false);
});

test('a failed property read is an error, not an empty issue', async (t) => {
  for (const status of [401, 403, 500, 503]) {
    await t.test(`HTTP ${status}`, async (st) => {
      const forge = stubForge(st, {
        [`/properties/${RECORD_KEY}`]: response({ status, text: 'synthetic Jira error body' }),
      });

      const result = await queryExpertContext({ issueKey: 'CLSD-7' }, rovoContext, { logger: quietLogger });

      assert.equal(result.success, false);
      assert.match(result.message, new RegExp(`HTTP ${status}`));
      assert.equal('hasHandover' in result, false);
      assert.equal('captureRequired' in result, false);
      // The response body goes to the Forge log only, never back to the agent.
      assert.equal(result.message.includes('synthetic Jira error body'), false);
      assert.equal(forge.errors.length, 1);
      // The capture-request property is not read after the first failure.
      assert.equal(forge.calls.length, 1);
    });
  }
});

test('the preview actions read Jira and Confluence as the user', async (t) => {
  const record = {
    recordType: 'expert-handover',
    issueKey: 'CLSD-6',
    version: 3,
    sections: {
      decisionRationale: 'a',
      failureRisk: 'b',
      mitigation: 'c',
      verificationEvidence: 'd',
      outstandingKnowledge: 'e',
    },
    confluence: { pageId: '91001', regulationTags: ['ISO 14971'] },
    audit: [],
  };

  for (const action of [previewHandoverSync, previewHandoverRecovery]) {
    await t.test(action.name, async (st) => {
      const forge = stubForge(st, {
        [`/properties/${RECORD_KEY}`]: response({ body: { value: record } }),
        '/wiki/api/v2/pages/91001': response({ status: 404, text: 'page not visible' }),
      });

      const result = await action({ issueKey: 'CLSD-6' }, rovoContext, {
        logger: quietLogger,
        // The recovery preview also reads recent events; keep that local.
        listEvents: async () => ({ events: [], hasMore: false }),
      });

      assert.equal(result.success, false, JSON.stringify(result));
      // The failure must come from the Confluence read, not from a Forge
      // runtime call that escaped the stubs.
      assert.doesNotMatch(String(result.message), /__forge_fetch__/);
      assert.deepEqual([...new Set(forge.calls.map((call) => call.product))].sort(), ['confluence', 'jira']);
      assert.ok(forge.calls.some((call) => call.url.startsWith('/wiki/api/v2/pages/91001')));
    });
  }
});
