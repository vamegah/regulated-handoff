import assert from 'node:assert/strict';
import test from 'node:test';

import {
  appendUniqueOperationalEvents,
  getDashboardLoadErrorMessage,
  getIncompleteScanMessage,
  getOperationalEventFailureState,
} from '../../src/domain/governance-ui.js';

test('appendUniqueOperationalEvents keeps existing order and appends unseen event IDs only', () => {
  const current = [
    { eventId: 'a', outcome: 'failed' },
    { eventId: 'b', outcome: 'partial' },
  ];
  const next = [
    { eventId: 'b', outcome: 'partial' },
    { eventId: 'c', outcome: 'blocked' },
    { eventId: 'd', outcome: 'succeeded' },
  ];

  assert.deepEqual(
    appendUniqueOperationalEvents(current, next),
    [...current, next[1], next[2]]
  );
  assert.equal(current.length, 2);
});

test('appendUniqueOperationalEvents handles empty pages and repeated page results', () => {
  const event = { eventId: 'same' };
  assert.deepEqual(appendUniqueOperationalEvents([], []), []);
  assert.deepEqual(appendUniqueOperationalEvents([event], [event]), [event]);
});

test('getIncompleteScanMessage states that dashboard metrics are bounded', () => {
  assert.equal(
    getIncompleteScanMessage(1000),
    'This project has more issues than the dashboard scanned in this refresh. Metrics below represent the 1000 most recently updated visible issues, not the entire project.'
  );
});

test('dashboard permission errors preserve actionable Jira messages', () => {
  assert.equal(
    getDashboardLoadErrorMessage(new Error('Browse Projects permission required')),
    'Browse Projects permission required'
  );
  assert.equal(getDashboardLoadErrorMessage({}), 'Unable to load project handover information.');
});

test('operational event errors clear stale feed state while keeping the reason visible', () => {
  assert.deepEqual(
    getOperationalEventFailureState(new Error('Project admin permission required')),
    {
      events: [],
      hasMore: false,
      cursor: null,
      retrievedAt: null,
      error: 'Project admin permission required',
    }
  );
  assert.equal(
    getOperationalEventFailureState({}).error,
    'Unable to retrieve operational events.'
  );
});
