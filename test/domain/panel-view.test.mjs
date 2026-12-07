import assert from 'node:assert/strict';
import test from 'node:test';

import {
  describeExpertRecord,
  describeHandoverStage,
  describePendingRequest,
  formatTimestamp,
  splitParagraphs,
} from '../../src/domain/panel-view.js';
import { buildCaptureRequest } from '../../src/domain/capture-request.js';

test('timestamps are shown to the minute in UTC', () => {
  assert.equal(formatTimestamp('2026-12-05T04:01:33.409Z'), '2026-12-05 04:01 UTC');
  // An offset is converted, so every viewer sees the same value.
  assert.equal(formatTimestamp('2026-12-05T06:01:33+02:00'), '2026-12-05 04:01 UTC');
});

test('missing or invalid timestamps say so instead of showing junk', () => {
  for (const value of [undefined, null, '', 'yesterday', 42]) {
    assert.equal(formatTimestamp(value), 'Not available', String(value));
  }
});

test('a request from the panel button does not claim a workflow change', () => {
  // This was a live defect: the panel said "Jira detected that this issue
  // entered the Handover workflow" after the button was used.
  const request = buildCaptureRequest({
    issueKey: 'CLSD-7',
    issueId: '10007',
    actor: 'expert-1',
    requestedAt: '2026-12-06T02:41:00.000Z',
    trigger: 'manual-issue-panel',
  });
  const text = describePendingRequest(request);

  assert.match(text.reason, /started from this panel/);
  assert.doesNotMatch(text.reason, /Jira detected/);
  assert.equal(text.timeLabel, 'Started');
  assert.equal(text.time, '2026-12-06 02:41 UTC');
});

test('a request from the Handover status says Jira detected it', () => {
  const request = buildCaptureRequest({
    issueKey: 'CLSD-7',
    issueId: '10007',
    actor: 'expert-1',
    requestedAt: '2026-12-06T02:41:00.000Z',
    trigger: 'jira-status-transition',
    targetStatus: 'Handover',
  });
  const text = describePendingRequest(request);

  assert.match(text.reason, /Jira detected that this issue entered the Handover status/);
  assert.equal(text.timeLabel, 'Detected');
});

test('a request without a trigger is treated as the status trigger', () => {
  // Requests written before the panel button existed have the status trigger.
  assert.equal(describePendingRequest({ status: 'pending' }).timeLabel, 'Detected');
  assert.equal(describePendingRequest(null).time, 'Not available');
});

test('record summaries use plain labels for the stored codes', () => {
  const summary = describeExpertRecord({
    version: 2,
    reviewStatus: 'pending-human-review',
    verificationStatus: 'unverified',
    capturedAt: '2026-12-05T04:01:33.409Z',
    confluence: { pageId: '91001' },
  });

  assert.deepEqual(summary, {
    version: '2',
    reviewStatus: 'Waiting for independent review',
    verificationStatus: 'Unverified',
    capturedAt: '2026-12-05 04:01 UTC',
    hasConfluenceDraft: true,
  });
});

test('every review and verification code the app writes has a label', () => {
  for (const reviewStatus of ['pending-human-review', 'reviewed', 'changes-requested']) {
    assert.notEqual(describeExpertRecord({ reviewStatus }).reviewStatus, reviewStatus);
  }
  for (const verificationStatus of ['unverified', 'evidence-partially-verified', 'evidence-verified']) {
    assert.notEqual(describeExpertRecord({ verificationStatus }).verificationStatus, verificationStatus);
  }
});

test('the fully verified label says it is not a regulatory approval', () => {
  assert.match(
    describeExpertRecord({ verificationStatus: 'evidence-verified' }).verificationStatus,
    /not a regulatory approval/
  );
});

test('unknown codes are shown as stored, and missing ones are marked', () => {
  const summary = describeExpertRecord({ reviewStatus: 'escalated', verificationStatus: '' });

  assert.equal(summary.reviewStatus, 'escalated');
  assert.equal(summary.verificationStatus, 'Not specified');
  assert.equal(summary.version, 'Not available');
  assert.equal(summary.hasConfluenceDraft, false);
});

// ---- Status tag and progress steps ----

function stepStatuses(stage) {
  return stage.steps.map((step) => `${step.id}:${step.status}`);
}

test('a new issue is not started and the interview is the current step', () => {
  const stage = describeHandoverStage(null, null);

  assert.deepEqual(stage.status, { label: 'Not started', appearance: 'default' });
  assert.deepEqual(stepStatuses(stage), [
    'requested:current', 'captured:unvisited', 'confluence:unvisited', 'reviewed:unvisited',
  ]);
});

test('a pending request moves the current step to capture', () => {
  const stage = describeHandoverStage(null, { status: 'pending' });

  assert.deepEqual(stage.status, { label: 'Interview pending', appearance: 'moved' });
  assert.deepEqual(stepStatuses(stage).slice(0, 2), ['requested:visited', 'captured:current']);
});

test('a panel draft is shown as a draft, not as captured', () => {
  const stage = describeHandoverStage({ recordType: 'expert-handover-draft' }, null);

  assert.deepEqual(stage.status, { label: 'Draft', appearance: 'new' });
  assert.deepEqual(stepStatuses(stage).slice(0, 2), ['requested:visited', 'captured:current']);
});

test('a captured record with a Confluence draft waits for review', () => {
  // This is CLSD-6 on the demo site.
  const stage = describeHandoverStage({
    recordType: 'expert-handover',
    reviewStatus: 'pending-human-review',
    confluence: { pageId: '91001' },
  }, null);

  assert.deepEqual(stage.status, { label: 'Awaiting review', appearance: 'inprogress' });
  assert.deepEqual(stepStatuses(stage), [
    'requested:visited', 'captured:visited', 'confluence:visited', 'reviewed:current',
  ]);
  assert.deepEqual(stage.steps.map((step) => step.percentageComplete), [100, 100, 100, 0]);
});

test('review outcomes set the status tag', () => {
  const reviewed = describeHandoverStage({ recordType: 'expert-handover', reviewStatus: 'reviewed', confluence: { pageId: '1' } });
  const changes = describeHandoverStage({ recordType: 'expert-handover', reviewStatus: 'changes-requested' });

  assert.deepEqual(reviewed.status, { label: 'Reviewed', appearance: 'success' });
  assert.ok(reviewed.steps.every((step) => step.status === 'visited'));
  assert.deepEqual(changes.status, { label: 'Changes requested', appearance: 'removed' });
});

test('steps follow the stored facts, even out of the usual order', () => {
  // Reviewed before any Confluence draft exists.
  const stage = describeHandoverStage({ recordType: 'expert-handover', reviewStatus: 'reviewed' });

  assert.deepEqual(stepStatuses(stage), [
    'requested:visited', 'captured:visited', 'confluence:current', 'reviewed:visited',
  ]);
});

test('exactly one step is current until every step is done', () => {
  const cases = [
    [null, null],
    [null, { status: 'pending' }],
    [{ recordType: 'expert-handover-draft' }, null],
    [{ recordType: 'expert-handover', reviewStatus: 'pending-human-review' }, null],
  ];

  for (const [record, pending] of cases) {
    const current = describeHandoverStage(record, pending).steps.filter((step) => step.status === 'current');
    assert.equal(current.length, 1, JSON.stringify(record));
  }
});

test('an unrecognised record shows no progress and a warning tag', () => {
  const stage = describeHandoverStage({ recordType: 'something-else' }, { status: 'pending' });

  assert.deepEqual(stage.status, { label: 'Unrecognised record', appearance: 'removed' });
  assert.deepEqual(stage.steps, []);
});

test('every status tag uses a valid UI Kit Lozenge appearance', () => {
  const valid = ['default', 'inprogress', 'moved', 'new', 'removed', 'success'];
  const records = [
    null,
    { recordType: 'expert-handover-draft' },
    { recordType: 'expert-handover', reviewStatus: 'pending-human-review' },
    { recordType: 'expert-handover', reviewStatus: 'reviewed' },
    { recordType: 'expert-handover', reviewStatus: 'changes-requested' },
    { recordType: 'other' },
  ];

  for (const record of records) {
    assert.ok(valid.includes(describeHandoverStage(record, null).status.appearance));
  }
});

test('stored text is split into paragraphs for display', () => {
  assert.deepEqual(splitParagraphs('First line.\n\n  Second line.  \r\nThird.'), ['First line.', 'Second line.', 'Third.']);
  assert.deepEqual(splitParagraphs(''), []);
  assert.deepEqual(splitParagraphs(undefined), []);
});
