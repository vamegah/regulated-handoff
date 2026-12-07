// Calculations behind the governance page's Overview tab. They are pure
// functions of the dashboard data so they can be tested under Node; the UI
// Kit file only lays the results out.

import { matchRegulationProfiles } from './interview-profiles.js';

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Colours. Each group has an Atlassian chart token (for the legend dots,
// drawn with UI Kit Box styles) and that token's light-theme hex value (for
// the chart, which only takes hex), so the dots and the chart match.
export const STATUS_GROUPS = [
  { key: 'completed', label: 'Completed', color: '#22A06B', token: 'color.chart.green.bold', states: ['Synchronized', 'Reviewed - not linked'] },
  { key: 'in-progress', label: 'In progress', color: '#4688EC', token: 'color.chart.blue.bold', states: ['Draft', 'Confluence sync pending', 'Changes requested'] },
  { key: 'pending-capture', label: 'Pending capture', color: '#BF63F3', token: 'color.chart.purple.bold', states: ['Capture pending'] },
  { key: 'awaiting-review', label: 'Awaiting review', color: '#2898BD', token: 'color.chart.teal.bold', states: ['Awaiting review', 'Revision awaiting review'] },
  // Everything else: no handover yet, needs inspection, unknown record.
  { key: 'other', label: 'Other / open', color: '#8C8F97', token: 'color.chart.gray.bold', states: null },
];

export const TREND_SERIES = [
  { key: 'Handover records', color: '#4688EC' },
  { key: 'Lifecycle events', color: '#BF63F3' },
];

// Count the scanned issues in each status group, in the fixed legend order.
// Percentages are whole numbers of the scanned total.
export function buildStatusDistribution(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const total = list.length;

  return STATUS_GROUPS.map((group) => {
    const count = list.filter((entry) =>
      group.states
        ? group.states.includes(entry.lifecycleStatus)
        : !STATUS_GROUPS.some((other) => other.states?.includes(entry.lifecycleStatus))
    ).length;

    return {
      key: group.key,
      label: group.label,
      color: group.color,
      token: group.token,
      count,
      percent: total > 0 ? Math.round((count / total) * 100) : 0,
    };
  });
}

function isValidTime(value) {
  return !Number.isNaN(Date.parse(value));
}

// Every timestamped lifecycle event stored on an issue: the record's audit
// list and the interview request's audit list.
function lifecycleEventTimes(entry) {
  const audits = [
    ...(Array.isArray(entry?.record?.audit) ? entry.record.audit : []),
    ...(Array.isArray(entry?.captureRequest?.audit) ? entry.captureRequest.audit : []),
  ];

  return audits.map((item) => item?.timestamp).filter(isValidTime).map(Date.parse);
}

// When the record first existed: its capture time, or its earliest audit
// entry when the capture time is missing.
function recordStartTime(entry) {
  if (!entry?.record) return null;
  if (isValidTime(entry.record.capturedAt)) return Date.parse(entry.record.capturedAt);

  const times = (Array.isArray(entry.record.audit) ? entry.record.audit : [])
    .map((item) => item?.timestamp)
    .filter(isValidTime)
    .map(Date.parse);

  return times.length > 0 ? Math.min(...times) : null;
}

// Rows for the trend line chart: [day label, value, series] for each of the
// last `days` days in UTC, oldest first. Both series come from timestamps
// stored on the records, so the chart never shows invented history.
export function buildLifecycleTrend(entries, now = Date.now(), days = 14) {
  const list = Array.isArray(entries) ? entries : [];
  const today = new Date(now);
  const todayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const starts = list.map(recordStartTime).filter((time) => time !== null);
  const eventTimes = list.flatMap(lifecycleEventTimes);
  const rows = [];

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dayStart = todayStart - offset * DAY_IN_MS;
    const dayEnd = dayStart + DAY_IN_MS;
    const date = new Date(dayStart);
    const label = `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;

    rows.push([label, starts.filter((time) => time < dayEnd).length, 'Handover records']);
    rows.push([
      label,
      eventTimes.filter((time) => time >= dayStart && time < dayEnd).length,
      'Lifecycle events',
    ]);
  }

  return rows;
}

// The checklist on the Compliance and governance card. Each item is a fact
// the page can check, never a compliance claim.
export function buildComplianceChecks({ metrics, scanComplete, operationalEventError }) {
  const overdue = Number(metrics?.overdue) || 0;
  const scanned = Number(metrics?.issuesScanned) || 0;

  return [
    {
      key: 'read-only',
      ok: true,
      label: 'Monitoring is read-only',
    },
    {
      key: 'overdue',
      ok: overdue === 0,
      label: overdue === 0
        ? 'No handovers past the operational thresholds'
        : `${overdue} ${overdue === 1 ? 'handover is' : 'handovers are'} past the operational thresholds`,
    },
    {
      key: 'scan',
      ok: scanComplete !== false,
      label: scanComplete !== false
        ? `All ${scanned} project issues scanned`
        : `Scan stopped after ${scanned} issues`,
    },
    {
      key: 'event-feed',
      ok: !operationalEventError,
      label: operationalEventError
        ? 'Operational event feed unavailable'
        : 'Operational event feed available',
    },
  ];
}

// Regulation names for an issue: from its labels (including "ISO" plus
// "14971" split labels) and from tags already set on its Confluence draft.
export function getRegulationNames(entry) {
  const fromLabels = matchRegulationProfiles(entry?.labels).map((match) => match.profile.name);
  const fromDraft = Array.isArray(entry?.record?.confluence?.regulationTags)
    ? entry.record.confluence.regulationTags.filter((tag) => typeof tag === 'string')
    : [];

  return [...new Set([...fromLabels, ...fromDraft])];
}

// Dot colour token for an event in the timeline, by what kind of event it
// is. The tokens follow Jira's light and dark themes.
export function getEventDotToken(eventName) {
  const name = String(eventName ?? '');

  if (/CHANGES_REQUESTED|FAILED|CONFLICT/.test(name)) return 'color.chart.red.bolder';
  if (/PROMOTED|COMPLETED|REVIEWED|SYNCHRONIZED|SYNCED/.test(name)) return 'color.chart.green.bold';
  if (/CAPTURE_REQUEST/.test(name)) return 'color.chart.purple.bold';
  if (/CREATED|REVISED|UPDATED/.test(name)) return 'color.chart.blue.bold';
  return 'color.chart.gray.bold';
}

// Short "Dec 4, 2026, 10:01 PM UTC" style text for the timeline and table.
export function formatShortTimestamp(value) {
  if (!isValidTime(value)) return 'Not available';

  const date = new Date(value);
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const period = hours < 12 ? 'AM' : 'PM';

  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}, ${hour12}:${minutes} ${period} UTC`;
}
