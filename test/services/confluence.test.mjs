import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createHandoverDraft,
  getHandoverConfluencePage,
  updateHandoverConfluenceDraft,
} from '../../src/services/confluence.js';

function makeRecord() {
  return {
    issueKey: 'REG-42',
    capturedBy: 'expert-1',
    capturedAt: '2026-12-04T12:00:00.000Z',
    verificationStatus: 'unverified',
    sections: {
      decisionRationale: 'Chosen after bench testing.',
      failureRisk: 'The assembly may overheat.',
      mitigation: 'Monitor temperature during operation.',
      verificationEvidence: 'See TEST-42.',
      outstandingKnowledge: 'Recheck before changing the assembly.',
    },
  };
}

function routeBuilder(strings, ...values) {
  return strings.reduce(
    (result, part, index) => result + part + (values[index] ?? ''),
    ''
  );
}

function makeResponse(body, { ok = true, status = 200, text = '' } = {}) {
  return {
    ok,
    status,
    async json() { return body; },
    async text() { return text; },
  };
}

test('createHandoverDraft sends escaped storage content with draft status', async () => {
  let captured;
  const result = await createHandoverDraft({
    record: {
      ...makeRecord(),
      sections: { ...makeRecord().sections, failureRisk: '<script>bad</script>' },
    },
    spaceId: ' 123 ',
    regulationTags: 'ISO 14971,ISO 26262',
  }, {
    routeBuilder,
    requestConfluence: async (path, options) => {
      captured = { path, options };
      return makeResponse({
        id: '456',
        title: 'Expert Handover - REG-42',
        status: 'draft',
        spaceId: '123',
        version: { number: 1 },
        _links: { webui: '/wiki/spaces/QMS/pages/456' },
      });
    },
  });

  const payload = JSON.parse(captured.options.body);
  assert.equal(captured.path, '/wiki/api/v2/pages');
  assert.equal(captured.options.method, 'POST');
  assert.equal(payload.spaceId, '123');
  assert.equal(payload.status, 'draft');
  assert.equal(payload.body.representation, 'storage');
  assert.ok(payload.body.value.includes('&lt;script&gt;bad&lt;/script&gt;'));
  assert.deepEqual(result, {
    pageId: '456',
    title: 'Expert Handover - REG-42',
    status: 'draft',
    spaceId: '123',
    version: 1,
    webUrl: '/wiki/spaces/QMS/pages/456',
    regulationTags: ['ISO 14971', 'ISO 26262'],
  });
});

test('createHandoverDraft rejects invalid spaces before making a request', async () => {
  let calls = 0;

  await assert.rejects(
    () => createHandoverDraft({ record: makeRecord(), spaceId: '../123' }, {
      requestConfluence: async () => { calls += 1; },
      routeBuilder,
    }),
    /numeric Confluence space ID/
  );
  assert.equal(calls, 0);
});

test('createHandoverDraft surfaces API errors without exposing response bodies', async () => {
  let logged = false;

  await assert.rejects(
    () => createHandoverDraft({ record: makeRecord(), spaceId: '123' }, {
      routeBuilder,
      logger: { error() { logged = true; } },
      requestConfluence: async () => makeResponse(null, {
        ok: false,
        status: 403,
        text: 'private response detail',
      }),
    }),
    (error) => {
      assert.match(error.message, /HTTP 403/);
      assert.ok(!error.message.includes('private response detail'));
      return true;
    }
  );
  assert.equal(logged, true);
});

test('getHandoverConfluencePage reads the draft body and validates the page ID', async () => {
  let path;
  const page = { id: '456', status: 'draft' };
  const result = await getHandoverConfluencePage(' 456 ', {
    routeBuilder,
    requestConfluence: async (requestPath) => {
      path = requestPath;
      return makeResponse(page);
    },
  });

  assert.equal(path, '/wiki/api/v2/pages/456?body-format=storage&get-draft=true');
  assert.deepEqual(result, page);

  await assert.rejects(
    () => getHandoverConfluencePage('../456', {
      requestConfluence: async () => assert.fail('must not call API'),
      routeBuilder,
    }),
    /numeric Confluence page ID/
  );
});

test('updateHandoverConfluenceDraft refuses stale versions and published pages', async () => {
  let calls = 0;
  const page = {
    id: '456',
    status: 'draft',
    title: 'Existing page',
    spaceId: '123',
    version: { number: 4 },
  };
  const dependencies = {
    routeBuilder,
    requestConfluence: async () => { calls += 1; return makeResponse({}); },
  };

  await assert.rejects(
    () => updateHandoverConfluenceDraft({
      page, expectedVersion: 3, body: '<p>Updated</p>', versionMessage: 'sync-1',
    }, dependencies),
    /changed after preview/
  );
  await assert.rejects(
    () => updateHandoverConfluenceDraft({
      page: { ...page, status: 'current' },
      expectedVersion: 4,
      body: '<p>Updated</p>',
      versionMessage: 'sync-1',
    }, dependencies),
    /not a draft/
  );
  assert.equal(calls, 0);
});

// Seen live: Confluence rejects a draft update with any other number
// ("DRAFT pages do not support multiple versions. Expected version: [1].
// Provided version: [2]").
test('updateHandoverConfluenceDraft sends the draft its own version number', async () => {
  let captured;
  const result = await updateHandoverConfluenceDraft({
    page: {
      id: '456',
      status: 'draft',
      title: 'Existing page',
      spaceId: '123',
      version: { number: 4 },
    },
    expectedVersion: 4,
    body: '<p>Updated</p>',
    versionMessage: 'Controlled sync op-1',
  }, {
    routeBuilder,
    requestConfluence: async (path, options) => {
      captured = { path, options };
      return makeResponse({ id: '456', status: 'draft', version: { number: 4 } });
    },
  });

  const payload = JSON.parse(captured.options.body);
  assert.equal(captured.path, '/wiki/api/v2/pages/456');
  assert.equal(captured.options.method, 'PUT');
  assert.equal(payload.status, 'draft');
  assert.equal(payload.version.number, 4);
  assert.equal(payload.version.message, 'Controlled sync op-1');
  assert.equal(payload.body.value, '<p>Updated</p>');
  assert.deepEqual(result, { id: '456', status: 'draft', version: { number: 4 } });
});

// ---- Failure and guard paths for the page read and the draft update ----

function silentLogger() {
  const errors = [];
  return { errors, error: (...args) => errors.push(args) };
}

const draftPage = {
  id: '456',
  status: 'draft',
  title: 'Expert Handover - REG-42',
  spaceId: '123',
  version: { number: 3 },
};

test('getHandoverConfluencePage reports a failed read without returning the body', async () => {
  const logger = silentLogger();

  await assert.rejects(
    () => getHandoverConfluencePage('456', {
      routeBuilder,
      logger,
      requestConfluence: async () => makeResponse(null, {
        ok: false,
        status: 404,
        text: 'page secret details',
      }),
    }),
    (error) => /HTTP 404/.test(error.message) && !error.message.includes('secret')
  );
  assert.equal(logger.errors.length, 1);
});

test('getHandoverConfluencePage rejects an invalid page ID before any request', async () => {
  let requests = 0;

  await assert.rejects(
    () => getHandoverConfluencePage('45 6', {
      routeBuilder,
      requestConfluence: async () => { requests += 1; return makeResponse({}); },
    }),
    /numeric Confluence page ID/
  );
  assert.equal(requests, 0);
});

test('updateHandoverConfluenceDraft guards version, draft status, and ID before writing', async (t) => {
  const cases = [
    ['missing expected version', { page: draftPage, expectedVersion: undefined }, /valid expected Confluence version/],
    ['zero expected version', { page: draftPage, expectedVersion: 0 }, /valid expected Confluence version/],
    ['stale page version', { page: draftPage, expectedVersion: 2 }, /changed after preview/],
    ['published page', { page: { ...draftPage, status: 'current' }, expectedVersion: 3 }, /not a draft/],
    ['bad page ID', { page: { ...draftPage, id: 'abc' }, expectedVersion: 3 }, /numeric Confluence page ID/],
  ];

  for (const [name, input, message] of cases) {
    await t.test(name, async () => {
      let requests = 0;

      await assert.rejects(
        () => updateHandoverConfluenceDraft(
          { ...input, body: '<p>x</p>', versionMessage: 'sync' },
          {
            routeBuilder,
            requestConfluence: async () => { requests += 1; return makeResponse({}); },
          }
        ),
        message
      );
      assert.equal(requests, 0);
    });
  }
});

test('updateHandoverConfluenceDraft keeps the version number, sends a draft, and returns the page', async () => {
  let sent;
  const result = await updateHandoverConfluenceDraft(
    { page: draftPage, expectedVersion: 3, body: '<p>new</p>', versionMessage: 'sync v4' },
    {
      routeBuilder,
      requestConfluence: async (path, options) => {
        sent = { path, options, body: JSON.parse(options.body) };
        return makeResponse({ id: '456', version: { number: 4 } });
      },
    }
  );

  assert.equal(sent.options.method, 'PUT');
  assert.equal(sent.path, '/wiki/api/v2/pages/456');
  assert.equal(sent.body.status, 'draft');
  assert.equal(sent.body.version.number, 3);
  assert.equal(sent.body.version.minorEdit, false);
  assert.equal(sent.body.body.value, '<p>new</p>');
  assert.equal(result.version.number, 4);
});

test('updateHandoverConfluenceDraft reports Confluence rejection without leaking the response', async () => {
  const logger = silentLogger();

  await assert.rejects(
    () => updateHandoverConfluenceDraft(
      { page: draftPage, expectedVersion: 3, body: '<p>x</p>', versionMessage: 'sync' },
      {
        routeBuilder,
        logger,
        requestConfluence: async () => makeResponse(null, {
          ok: false,
          status: 409,
          text: 'conflict secret body',
        }),
      }
    ),
    (error) => /HTTP 409/.test(error.message) && !error.message.includes('secret')
  );
  assert.equal(logger.errors.length, 1);
});

test('createHandoverDraft stores the draft link as a same-site /wiki path', async () => {
  const result = await createHandoverDraft({
    record: makeRecord(),
    spaceId: '360449',
  }, {
    routeBuilder,
    requestConfluence: async () => makeResponse({
      id: '5570562',
      title: 'Expert Handover - REG-42',
      status: 'draft',
      spaceId: '360449',
      version: { number: 1 },
      // What Confluence returned for the demo-site draft: relative to /wiki.
      _links: { webui: '/pages/resumedraft.action?draftId=5570562&draftShareId=abc' },
    }),
  });

  assert.equal(result.webUrl, '/wiki/pages/resumedraft.action?draftId=5570562&draftShareId=abc');
});
