import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildCaptureRequest,
  CAPTURE_REQUEST_RECORD_TYPE,
  TRIGGER_MANUAL_PANEL,
  TRIGGER_STATUS_TRANSITION,
} from '../../src/domain/capture-request.js';

const requestedAt = '2026-12-04T12:00:00.000Z';

test('status-transition requests keep the stored shape and target status', () => {
  const request = buildCaptureRequest({
    issueKey: 'REG-1',
    issueId: 100,
    actor: 'expert-1',
    requestedAt,
    trigger: TRIGGER_STATUS_TRANSITION,
    targetStatus: 'Handover',
  });

  assert.equal(request.recordType, CAPTURE_REQUEST_RECORD_TYPE);
  assert.equal(request.schemaVersion, 1);
  assert.equal(request.issueId, '100');
  assert.equal(request.status, 'pending');
  assert.equal(request.trigger, 'jira-status-transition');
  assert.equal(request.targetStatus, 'Handover');
  assert.equal(request.requestedBy, 'expert-1');
  assert.equal(request.verificationStatus, 'not-started');
  assert.deepEqual(request.audit, [
    { event: 'CAPTURE_REQUEST_CREATED', actor: 'expert-1', timestamp: requestedAt },
  ]);
});

test('manual panel requests have no target status and say who started them', () => {
  const request = buildCaptureRequest({
    issueKey: 'REG-1',
    issueId: '100',
    actor: 'expert-1',
    requestedAt,
    trigger: TRIGGER_MANUAL_PANEL,
    targetStatus: 'Handover',
  });

  assert.equal(request.trigger, 'manual-issue-panel');
  assert.equal(request.targetStatus, null);
  assert.match(request.instructions, /issue panel/);
});

test('requests never contain expert statements', () => {
  const request = buildCaptureRequest({
    issueKey: 'REG-1',
    issueId: '100',
    actor: null,
    requestedAt,
  });

  assert.equal(request.requestedBy, null);
  assert.equal('sections' in request, false);
});

test('invalid input is rejected', () => {
  assert.throws(
    () => buildCaptureRequest({ issueId: '1', requestedAt }),
    /issue key and ID/
  );
  assert.throws(
    () => buildCaptureRequest({ issueKey: 'REG-1', requestedAt }),
    /issue key and ID/
  );
  assert.throws(
    () => buildCaptureRequest({
      issueKey: 'REG-1',
      issueId: '1',
      requestedAt,
      trigger: 'webhook',
    }),
    /Unknown capture request trigger/
  );
});
