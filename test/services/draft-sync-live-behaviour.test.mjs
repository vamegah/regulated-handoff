import assert from 'node:assert/strict';
import test from 'node:test';

import { synchronizeHandoverToConfluenceImpl } from '../../src/index.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';
import { renderHandoverPageBody } from '../../src/domain/confluence-content.js';

// Sync against a fake Confluence that behaves like the real one did on the
// demo site on 2026-12-08:
//   - a draft stays at version 1, and an update with any other number is
//     rejected with HTTP 400 ("DRAFT pages do not support multiple versions.
//     Expected version: [1]. Provided version: [2]");
//   - the stored HTML is reformatted (spacing collapsed, <br/> as <br />,
//     em dash as &mdash;) and the version message is not kept.
// The older tests used a fake that versioned drafts and kept the exact HTML,
// which is why every live sync failed while they passed.

const RECORD_KEY = 'regulated-handoff-context.record.v1';
const sections = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Synthetic ${section} statement for the live-behaviour test.`])
);

function makeRecord(overrides = {}) {
  return {
    recordType: 'expert-handover',
    issueKey: 'CLSD-6',
    version: 5,
    capturedBy: 'expert-1',
    capturedAt: '2026-12-05T04:01:33.000Z',
    status: 'draft',
    reviewStatus: 'reviewed',
    verificationStatus: 'unverified',
    sections,
    audit: [],
    confluence: {
      pageId: '5570562',
      webUrl: '/wiki/pages/resumedraft.action?draftId=5570562',
      regulationTags: [],
      syncStatus: 'linked',
    },
    ...overrides,
  };
}

// What Confluence does to the HTML it stores.
function confluenceReformat(html) {
  return html
    .replace(/\s*\n\s*/g, ' ')
    .replace(/<br\/>/g, '<br />')
    .replace(/<hr\/>/g, '<hr />')
    .replace(/\u2014/g, '&mdash;')
    .replace(/>\s+</g, '><')
    .trim();
}

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
    async text() { return typeof body === 'string' ? body : JSON.stringify(body); },
  };
}

function createHarness(record, initialBody) {
  let currentRecord = structuredClone(record);
  const draft = {
    id: '5570562',
    status: 'draft',
    title: 'Expert Handover - CLSD-6',
    spaceId: '360449',
    version: { number: 1 },
    body: { storage: { value: confluenceReformat(initialBody) } },
    _links: { webui: '/pages/resumedraft.action?draftId=5570562&draftShareId=synthetic' },
  };
  const puts = [];
  const logLines = [];
  const locks = new Map();

  const dependencies = {
    clock: () => new Date('2026-12-08T20:30:00.000Z'),
    logger: { error() {}, warn() {}, log: (...args) => logLines.push(args) },
    recordStage: async () => {},
    readProperty: async (_issueKey, propertyKey) => (propertyKey === RECORD_KEY ? structuredClone(currentRecord) : null),
    storage: {
      async set(key, value) {
        if (locks.has(key)) throw new Error('lock exists');
        locks.set(key, value);
      },
      async delete(key) { locks.delete(key); },
    },
    routeBuilder: (strings, ...values) => strings.reduce((out, part, i) => out + part + (values[i] ?? ''), ''),
    async requestJira(path, options = {}) {
      if (String(path).includes('/mypermissions')) {
        return response(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: false } } });
      }
      if (options.method === 'PUT') {
        currentRecord = JSON.parse(options.body);
        return response(200, {});
      }
      return response(404, null);
    },
    async requestConfluence(path, options = {}) {
      if (options.method === 'PUT') {
        const payload = JSON.parse(options.body);
        puts.push(payload);

        if (payload.version?.number !== draft.version.number) {
          return response(400, {
            errors: [{
              status: 400,
              code: 'BAD_REQUEST',
              title: `DRAFT pages do not support multiple versions. Expected version: [${draft.version.number}]. Provided version: [${payload.version?.number}]`,
            }],
          });
        }

        // Kept at version 1; the version message is not stored.
        draft.body = { storage: { value: confluenceReformat(payload.body.value) } };
        return response(200, structuredClone(draft));
      }

      return response(200, structuredClone(draft));
    },
  };

  return {
    dependencies,
    puts,
    logLines,
    getRecord: () => structuredClone(currentRecord),
    getDraftText: () => draft.body.storage.value,
  };
}

const payload = {
  issueKey: 'CLSD-6',
  expectedRecordVersion: 5,
  expectedConfluenceVersion: 1,
  confirmation: 'The expert confirmed the displayed changes may replace the draft.',
};

test('R5: a draft that already matches is synchronized without a Confluence update', async () => {
  const record = makeRecord();
  const harness = createHarness(record, renderHandoverPageBody(record, []));

  const result = await synchronizeHandoverToConfluenceImpl(payload, { principal: { accountId: 'expert-1' } }, harness.dependencies);

  assert.equal(result.success, true, result.message);
  // Confluence's reformatting alone is not a change.
  assert.equal(harness.puts.length, 0);
  assert.equal(harness.getRecord().confluence.syncStatus, 'synced');
  assert.equal(harness.getRecord().confluence.lastSynchronizedRecordVersion, 5);
  assert.deepEqual(harness.logLines.at(-1), ['Confluence draft synchronized:', 'CLSD-6', 5, '5570562']);
});

test('R6: a manually edited draft is restored with version 1 and verified', async () => {
  const record = makeRecord();
  const edited = renderHandoverPageBody(record, []).replace(
    'Synthetic verificationEvidence statement',
    'Manually edited verificationEvidence statement'
  );
  const harness = createHarness(record, edited);

  const result = await synchronizeHandoverToConfluenceImpl(payload, { principal: { accountId: 'expert-1' } }, harness.dependencies);

  assert.equal(result.success, true, result.message);
  assert.equal(harness.puts.length, 1);
  assert.equal(harness.puts[0].version.number, 1, 'drafts must be sent their own version');
  assert.equal(harness.puts[0].status, 'draft');
  assert.ok(harness.getDraftText().includes('Synthetic verificationEvidence statement'));
  assert.ok(!harness.getDraftText().includes('Manually edited'));
  assert.equal(harness.getRecord().confluence.syncStatus, 'synced');
  assert.equal(harness.getRecord().confluence.lastSynchronizedRecordVersion, 5);
});

test('a repeated sync after the restore makes no further Confluence update', async () => {
  const record = makeRecord();
  const edited = renderHandoverPageBody(record, []).replace('Synthetic mitigation statement', 'Changed mitigation statement');
  const harness = createHarness(record, edited);
  const context = { principal: { accountId: 'expert-1' } };

  await synchronizeHandoverToConfluenceImpl(payload, context, harness.dependencies);
  const second = await synchronizeHandoverToConfluenceImpl(payload, context, harness.dependencies);

  assert.equal(second.success, true, second.message);
  assert.equal(harness.puts.length, 1, 'the second sync must not update the page again');
});
