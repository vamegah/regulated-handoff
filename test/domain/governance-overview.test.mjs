import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  buildComplianceChecks,
  buildLifecycleTrend,
  buildStatusDistribution,
  formatShortTimestamp,
  getEventDotToken,
  getRegulationNames,
  STATUS_GROUPS,
  TREND_SERIES,
} from '../../src/domain/governance-overview.js';

const NOW = Date.parse('2026-12-07T12:00:00.000Z');

test('the status chart groups every scanned issue exactly once', () => {
  const entries = [
    'Synchronized', 'Reviewed - not linked', 'Draft', 'Changes requested',
    'Capture pending', 'Awaiting review', 'Revision awaiting review',
    'No handover', 'Needs inspection', 'Unknown record',
  ].map((lifecycleStatus) => ({ lifecycleStatus }));

  const groups = buildStatusDistribution(entries);

  assert.deepEqual(groups.map((group) => [group.label, group.count]), [
    ['Completed', 2],
    ['In progress', 2],
    ['Pending capture', 1],
    ['Awaiting review', 2],
    ['Other / open', 3],
  ]);
  assert.equal(groups.reduce((sum, group) => sum + group.count, 0), entries.length);
  assert.deepEqual(groups.map((group) => group.percent), [20, 20, 10, 20, 30]);
});

test('every lifecycle state is in a named group or deliberately in Other', () => {
  // Read the states from governance-status.js so a new state is noticed.
  const source = fs.readFileSync(new URL('../../src/domain/governance-status.js', import.meta.url), 'utf8');
  const body = source.slice(
    source.indexOf('export function getLifecycleStatus'),
    source.indexOf('export function getOverdueReasons')
  );
  const states = [...new Set([...body.matchAll(/(?:return|\?|:)\s*'([A-Z][A-Za-z -]+)'/g)].map((m) => m[1]))];
  const named = STATUS_GROUPS.flatMap((group) => group.states ?? []);
  const other = states.filter((state) => !named.includes(state));

  assert.deepEqual(other.sort(), ['Needs inspection', 'No handover', 'Unknown record']);
});

test('an empty project gives zero counts without dividing by zero', () => {
  const groups = buildStatusDistribution([]);

  assert.ok(groups.every((group) => group.count === 0 && group.percent === 0));
  assert.equal(buildStatusDistribution(undefined).length, 5);
});

test('the trend has one row per series per day, oldest first, in UTC', () => {
  const rows = buildLifecycleTrend([], NOW, 14);

  assert.equal(rows.length, 28);
  assert.deepEqual(rows[0], ['Nov 24', 0, 'Handover records']);
  assert.deepEqual(rows[1], ['Nov 24', 0, 'Lifecycle events']);
  assert.deepEqual(rows.at(-1), ['Dec 7', 0, 'Lifecycle events']);
});

test('handover records accumulate from capture time and events count per day', () => {
  const entries = [
    {
      record: {
        capturedAt: '2026-12-05T04:01:33.000Z',
        audit: [
          { event: 'DRAFT_CREATED', timestamp: '2026-12-04T21:39:00.000Z' },
          { event: 'DRAFT_PROMOTED_TO_EXPERT', timestamp: '2026-12-05T04:01:33.000Z' },
        ],
      },
      captureRequest: { audit: [{ event: 'CAPTURE_REQUEST_CREATED', timestamp: '2026-12-04T20:38:00.000Z' }] },
    },
    // No capture time: the earliest audit entry is used.
    { record: { audit: [{ event: 'DRAFT_CREATED', timestamp: '2026-12-06T09:00:00.000Z' }] } },
    // No record yet: counts as an event only.
    { captureRequest: { audit: [{ event: 'CAPTURE_REQUEST_CREATED', timestamp: '2026-12-06T02:41:00.000Z' }] } },
    // Bad timestamps are ignored.
    { record: { capturedAt: 'soon', audit: [{ timestamp: 'never' }] } },
  ];
  const rows = buildLifecycleTrend(entries, NOW, 14);
  const value = (day, series) => rows.find((row) => row[0] === day && row[2] === series)[1];

  assert.equal(value('Dec 4', 'Handover records'), 0);
  assert.equal(value('Dec 5', 'Handover records'), 1);
  assert.equal(value('Dec 6', 'Handover records'), 2);
  assert.equal(value('Dec 7', 'Handover records'), 2);
  assert.equal(value('Dec 4', 'Lifecycle events'), 2);
  assert.equal(value('Dec 5', 'Lifecycle events'), 1);
  assert.equal(value('Dec 6', 'Lifecycle events'), 2);
});

test('compliance checks report facts and never claim compliance', () => {
  const healthy = buildComplianceChecks({ metrics: { overdue: 0, issuesScanned: 7 }, scanComplete: true, operationalEventError: '' });

  assert.ok(healthy.every((check) => check.ok));
  assert.equal(healthy[2].label, 'All 7 project issues scanned');

  const problems = buildComplianceChecks({ metrics: { overdue: 2, issuesScanned: 1000 }, scanComplete: false, operationalEventError: 'HTTP 503' });

  assert.deepEqual(problems.map((check) => check.ok), [true, false, false, false]);
  assert.equal(problems[1].label, '2 handovers are past the operational thresholds');
  assert.equal(problems[2].label, 'Scan stopped after 1000 issues');
  assert.equal(buildComplianceChecks({ metrics: { overdue: 1 } })[1].label, '1 handover is past the operational thresholds');

  for (const check of [...healthy, ...problems]) {
    assert.doesNotMatch(check.label, /\bcomplian|\bcertif|\bapprov/i);
  }
});

test('regulation names come from labels and the Confluence draft tags', () => {
  assert.deepEqual(getRegulationNames({ labels: ['ISO', '14971'] }), ['ISO 14971']);
  assert.deepEqual(
    getRegulationNames({ labels: ['iso-26262'], record: { confluence: { regulationTags: ['ISO 26262', 'Site SOP-12'] } } }),
    ['ISO 26262', 'Site SOP-12']
  );
  assert.deepEqual(getRegulationNames({}), []);
});

test('timeline dots use the event kind', () => {
  assert.equal(getEventDotToken('CAPTURE_REQUEST_CREATED'), 'color.chart.purple.bold');
  assert.equal(getEventDotToken('DRAFT_PROMOTED_TO_EXPERT'), 'color.chart.green.bold');
  assert.equal(getEventDotToken('CAPTURE_REQUEST_COMPLETED'), 'color.chart.green.bold');
  assert.equal(getEventDotToken('DRAFT_CREATED'), 'color.chart.blue.bold');
  assert.equal(getEventDotToken('REVIEW_CHANGES_REQUESTED'), 'color.chart.red.bolder');
  assert.equal(getEventDotToken(undefined), 'color.chart.gray.bold');
});

// Light-theme values of the installed Atlassian tokens.
function lightTokenValue(token) {
  const theme = fs.readFileSync(
    new URL('../../node_modules/@atlaskit/tokens/dist/esm/artifacts/themes/atlassian-light.js', import.meta.url),
    'utf8'
  );
  const css = '--ds-' + token.replace(/^color\./, '').replace(/\./g, '-');
  const match = theme.match(new RegExp(css.replace(/[-]/g, '\\-') + ':\\s*(#[0-9A-Fa-f]{6})'));
  return match ? match[1].toUpperCase() : null;
}

test('every dot token exists and the chart hex matches its token', () => {
  // A token missing from the installed set renders nothing; this was seen
  // live when the dots were drawn with a hex colour prop.
  for (const group of STATUS_GROUPS) {
    assert.equal(lightTokenValue(group.token), group.color.toUpperCase(), group.label);
  }
  for (const name of ['CAPTURE_REQUEST_CREATED', 'DRAFT_CREATED', 'CHANGES_REQUESTED', 'COMPLETED', 'OTHER']) {
    assert.ok(lightTokenValue(getEventDotToken(name)), name);
  }
});

test('trend colours match the blue and purple chart tokens', () => {
  assert.deepEqual(
    TREND_SERIES.map((series) => series.color),
    [lightTokenValue('color.chart.blue.bold'), lightTokenValue('color.chart.purple.bold')]
  );
});

test('short timestamps are in UTC with a 12-hour clock', () => {
  assert.equal(formatShortTimestamp('2026-12-05T20:43:11.000Z'), 'Dec 5, 2026, 8:43 PM UTC');
  assert.equal(formatShortTimestamp('2026-12-04T00:05:00.000Z'), 'Dec 4, 2026, 12:05 AM UTC');
  assert.equal(formatShortTimestamp('2026-12-04T12:00:00.000Z'), 'Dec 4, 2026, 12:00 PM UTC');
  assert.equal(formatShortTimestamp('later'), 'Not available');
});
