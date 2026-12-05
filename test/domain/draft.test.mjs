import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildDraftRecord,
  DRAFT_RECORD_TYPE,
  getDraftSaveConflict,
} from '../../src/domain/draft.js';
import { HANDOVER_SECTIONS } from '../../src/domain/handover.js';
import { MAX_RECORD_SIZE_BYTES } from '../../src/domain/revision.js';

const capturedAt = '2026-12-04T12:00:00.000Z';

function makeForm(value = '') {
  return Object.fromEntries(HANDOVER_SECTIONS.map((section) => [section, value]));
}

function build(overrides = {}) {
  return buildDraftRecord({
    issueKey: ' REG-42 ',
    accountId: 'account-1',
    form: { ...makeForm('  '), decisionRationale: '  Confirmed choice.  ' },
    capturedAt,
    ...overrides,
  });
}

test('buildDraftRecord creates a trimmed draft with one audit event', () => {
  const record = build();

  assert.equal(record.issueKey, 'REG-42');
  assert.equal(record.recordType, DRAFT_RECORD_TYPE);
  assert.equal(record.version, 1);
  assert.equal(record.status, 'draft');
  assert.equal(record.verificationStatus, 'unverified');
  assert.equal(record.sections.decisionRationale, 'Confirmed choice.');
  assert.equal(record.sections.failureRisk, '');
  assert.equal(record.capturedBy, 'account-1');
  assert.equal(record.audit[0].event, 'DRAFT_CREATED');
  assert.equal(record.audit[0].version, 1);
});

test('buildDraftRecord updates the version and preserves creation time and bounded audit', () => {
  const existingRecord = {
    recordType: DRAFT_RECORD_TYPE,
    version: 4,
    createdAt: '2026-11-01T00:00:00.000Z',
    audit: Array.from({ length: 50 }, (_, index) => ({ event: `E${index}` })),
  };
  const record = build({ existingRecord });

  assert.equal(record.version, 5);
  assert.equal(record.createdAt, existingRecord.createdAt);
  assert.equal(record.audit.length, 50);
  assert.equal(record.audit[0].event, 'E1');
  assert.equal(record.audit[49].event, 'DRAFT_UPDATED');
  assert.equal(existingRecord.version, 4);
});

test('buildDraftRecord accepts exact section and combined character boundaries', () => {
  const maximumField = makeForm('');
  maximumField.decisionRationale = 'x'.repeat(4000);
  assert.equal(
    build({ form: maximumField }).sections.decisionRationale.length,
    4000
  );

  const exactTotal = Object.fromEntries(
    HANDOVER_SECTIONS.map((section) => [section, 'x'.repeat(2400)])
  );
  const record = build({ form: exactTotal });
  assert.equal(
    Object.values(record.sections).reduce((total, value) => total + value.length, 0),
    12000
  );
});

test('buildDraftRecord rejects empty, oversized, malformed, and protected drafts', () => {
  assert.throws(
    () => build({ form: makeForm('  ') }),
    /at least one handover response/
  );
  assert.throws(
    () => build({ form: { ...makeForm(''), failureRisk: 'x'.repeat(4001) } }),
    /4,000 character limit/
  );
  assert.throws(
    () => build({ form: Object.fromEntries(HANDOVER_SECTIONS.map((section) => [section, 'x'.repeat(2600)])) }),
    /combined handover responses exceed/
  );
  assert.throws(
    () => build({ form: { ...makeForm(''), failureRisk: 123 } }),
    /response must be text/
  );
  assert.throws(
    () => build({ existingRecord: { recordType: 'expert-handover' } }),
    /protected handover record/
  );
  assert.throws(
    () => build({ issueKey: 'bad key' }),
    /valid Jira issue key/
  );
});

test('buildDraftRecord rejects invalid versions and oversized Jira properties', () => {
  assert.throws(
    () => build({ existingRecord: { recordType: DRAFT_RECORD_TYPE, version: 'bad' } }),
    /invalid version/
  );
  assert.throws(
    () => build({ existingRecord: {
      recordType: DRAFT_RECORD_TYPE,
      version: 1,
      audit: [{ details: 'x'.repeat(MAX_RECORD_SIZE_BYTES) }],
    } }),
    /safe Jira property size limit/
  );
});

test('getDraftSaveConflict allows first save and same-version draft saves', () => {
  assert.equal(getDraftSaveConflict(null, null), null);
  const existing = { recordType: DRAFT_RECORD_TYPE, capturedAt };
  assert.equal(getDraftSaveConflict(existing, { ...existing }), null);
});

test('getDraftSaveConflict rejects concurrent creation, stale edits, and protected records', () => {
  const draft = { recordType: DRAFT_RECORD_TYPE, capturedAt };

  assert.equal(
    getDraftSaveConflict(null, draft).code,
    'draft-created-elsewhere'
  );
  assert.equal(
    getDraftSaveConflict(draft, { ...draft, capturedAt: 'newer' }).code,
    'draft-changed-elsewhere'
  );
  assert.equal(
    getDraftSaveConflict(draft, null).code,
    'draft-changed-elsewhere'
  );
  assert.equal(
    getDraftSaveConflict(draft, { recordType: 'expert-handover' }).code,
    'protected-record'
  );
  assert.equal(
    getDraftSaveConflict(draft, { recordType: 'unknown' }).code,
    'protected-record'
  );
});
