import assert from 'node:assert/strict';
import test from 'node:test';

import {
  describeExpertRecord,
  describePendingRequest,
  formatTimestamp,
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
