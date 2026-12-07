import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  appendUniqueOperationalEvents,
  getDashboardLoadErrorMessage,
  getIncompleteScanMessage,
  getLifecycleAppearance,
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

test('every lifecycle state the dashboard can produce has a status-tag colour', () => {
  const valid = ['default', 'inprogress', 'moved', 'new', 'removed', 'success'];

  // Read the states straight from governance-status.js, so a new state
  // without a colour fails this test.
  const source = fs.readFileSync(
    new URL('../../src/domain/governance-status.js', import.meta.url),
    'utf8'
  );
  // Only getLifecycleStatus returns states; the overdue reasons that follow
  // it are not states.
  const body = source.slice(
    source.indexOf('export function getLifecycleStatus'),
    source.indexOf('export function getOverdueReasons')
  );
  const states = [...new Set(
    [...body.matchAll(/(?:return|\?|:)\s*'([A-Z][A-Za-z -]+)'/g)].map((match) => match[1])
  )];

  assert.equal(states.length, 11, `found: ${states.join(', ')}`);
  for (const state of states) {
    const appearance = getLifecycleAppearance(state);
    assert.ok(valid.includes(appearance), state);
    if (state !== 'No handover') {
      assert.notEqual(appearance, 'default', `${state} needs its own colour`);
    }
  }
});

test('lifecycle colours separate attention states from finished ones', () => {
  assert.equal(getLifecycleAppearance('Changes requested'), 'removed');
  assert.equal(getLifecycleAppearance('Needs inspection'), 'removed');
  assert.equal(getLifecycleAppearance('Synchronized'), 'success');
  assert.equal(getLifecycleAppearance('Awaiting review'), 'inprogress');
  assert.equal(getLifecycleAppearance('Something new'), 'default');
  assert.equal(getLifecycleAppearance(undefined), 'default');
});
