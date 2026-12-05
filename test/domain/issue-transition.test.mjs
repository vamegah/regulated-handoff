import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getProjectKeyFromIssueKey,
  HANDOVER_STATUS_NAME,
  isHandoverTransition,
} from '../../src/domain/issue-transition.js';

test('isHandoverTransition accepts status field variants and case-insensitive destination', () => {
  assert.equal(isHandoverTransition({
    changelog: { items: [{ field: 'Status', toString: 'handover' }] },
  }), true);
  assert.equal(isHandoverTransition({
    changelog: { items: [{ fieldId: 'status', toString: ' Handover ' }] },
  }), true);
});

test('isHandoverTransition ignores non-status changes and other destinations', () => {
  assert.equal(HANDOVER_STATUS_NAME, 'Handover');
  assert.equal(isHandoverTransition({
    changelog: { items: [{ field: 'resolution', toString: 'Handover' }] },
  }), false);
  assert.equal(isHandoverTransition({
    changelog: { items: [{ field: 'status', toString: 'In Progress' }] },
  }), false);
  assert.equal(isHandoverTransition({
    changelog: { items: [{ fieldId: 'status', toString: null }] },
  }), false);
});

test('isHandoverTransition handles missing and malformed changelog payloads', () => {
  assert.equal(isHandoverTransition(null), false);
  assert.equal(isHandoverTransition({}), false);
  assert.equal(isHandoverTransition({ changelog: { items: {} } }), false);
});

test('getProjectKeyFromIssueKey returns only valid uppercase project keys', () => {
  assert.equal(getProjectKeyFromIssueKey('REG_1-42'), 'REG_1');
  assert.equal(getProjectKeyFromIssueKey('reg-42'), null);
  assert.equal(getProjectKeyFromIssueKey('REG-'), null);
  assert.equal(getProjectKeyFromIssueKey('OTHER/REG-4'), null);
  assert.equal(getProjectKeyFromIssueKey(null), null);
});
