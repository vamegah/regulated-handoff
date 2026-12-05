import assert from 'node:assert/strict';
import test from 'node:test';

import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';
import { DRAFT_RECORD_TYPE } from '../../src/domain/draft.js';
import {
  getIssuePanelRecordAccess,
  saveIssuePanelDraft,
} from '../../src/services/issue-panel-drafts.js';

const PROPERTY_KEY = 'handover.record';
const form = Object.fromEntries(
  HANDOVER_SECTIONS.map((section) => [section, `Context for ${section}`])
);

function response(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() { return body; },
  };
}

test('issue panel access permits absent and draft records but protects expert and unknown records', () => {
  assert.deepEqual(getIssuePanelRecordAccess(null), {
    isEditableDraft: false,
    hasExpertRecord: false,
    hasUnknownRecord: false,
    isLocked: false,
  });
  assert.equal(getIssuePanelRecordAccess({ recordType: DRAFT_RECORD_TYPE }).isLocked, false);
  assert.equal(getIssuePanelRecordAccess({ recordType: 'expert-handover' }).isLocked, true);

  const unknown = getIssuePanelRecordAccess({ recordType: 'future-record-v2' });
  assert.equal(unknown.hasUnknownRecord, true);
  assert.equal(unknown.isLocked, true);
});

test('saveIssuePanelDraft creates a draft and confirms it was written', async () => {
  const requests = [];
  const result = await saveIssuePanelDraft({
    requestJira: async (path, options = {}) => {
      requests.push({ path, options });
      return options.method === 'PUT'
        ? response(null, { status: 204 })
        : response(null, { ok: false, status: 404 });
    },
    issueKey: 'REG-12',
    accountId: 'account-1',
    form,
    existingRecord: null,
    capturedAt: '2026-12-04T12:00:00.000Z',
    propertyKey: PROPERTY_KEY,
  });

  assert.equal(result.saved, true);
  assert.equal(result.record.recordType, DRAFT_RECORD_TYPE);
  assert.equal(result.record.version, 1);
  assert.equal(result.record.capturedBy, 'account-1');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].options.method, 'PUT');
});

test('saveIssuePanelDraft refreshes the panel and refuses a concurrent protected record', async () => {
  const expertRecord = { recordType: 'expert-handover', version: 1 };
  let writes = 0;
  const result = await saveIssuePanelDraft({
    requestJira: async (_path, options = {}) => {
      if (options.method === 'PUT') {
        writes += 1;
        return response(null, { status: 204 });
      }
      return response({ value: expertRecord });
    },
    issueKey: 'REG-12',
    form,
    existingRecord: null,
    capturedAt: '2026-12-04T12:00:00.000Z',
    propertyKey: PROPERTY_KEY,
  });

  assert.equal(result.saved, false);
  assert.equal(result.conflict.code, 'protected-record');
  assert.equal(result.latestRecord, expertRecord);
  assert.equal(writes, 0);
});

test('saveIssuePanelDraft rejects locked records before making a Jira request', async () => {
  let requests = 0;
  await assert.rejects(
    () => saveIssuePanelDraft({
      requestJira: async () => { requests += 1; },
      issueKey: 'REG-12',
      form,
      existingRecord: { recordType: 'future-record-v2' },
      capturedAt: '2026-12-04T12:00:00.000Z',
      propertyKey: PROPERTY_KEY,
    }),
    /protected from modification/
  );
  assert.equal(requests, 0);
});

test('saveIssuePanelDraft reports Jira write failures to the UI', async () => {
  await assert.rejects(
    () => saveIssuePanelDraft({
      requestJira: async (_path, options = {}) => options.method === 'PUT'
        ? response(null, { ok: false, status: 403 })
        : response(null, { ok: false, status: 404 }),
      issueKey: 'REG-12',
      form,
      existingRecord: null,
      capturedAt: '2026-12-04T12:00:00.000Z',
      propertyKey: PROPERTY_KEY,
    }),
    /Unable to save handover record \(403\)\. Check your Jira permissions\./
  );
});
