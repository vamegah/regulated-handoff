// Calculations behind the governance page's Overview tab. They are pure
// functions of the dashboard data so they can be tested under Node; the UI
// Kit file only lays the results out.

import { matchRegulationProfiles } from './interview-profiles.js';

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Chart colours. The chart takes hex values, so the legend dots use the
// same values in both light and dark mode.
export const STATUS_GROUPS = [
  { key: 'completed', label: 'Completed', color: '#22A06B', states: ['Synchronized', 'Reviewed - not linked'] },
  { key: 'in-progress', label: 'In progress', color: '#1D7AFC', states: ['Draft', 'Confluence sync pending', 'Changes requested'] },
  { key: 'pending-capture', label: 'Pending capture', color: '#8F7EE7', states: ['Capture pending'] },
  { key: 'awaiting-review', label: 'Awaiting review', color: '#6CC3E0', states: ['Awaiting review', 'Revision awaiting review'] },
  // Everything else: no handover yet, needs inspection, unknown record.
  { key: 'other', label: 'Other / open', color: '#B3B9C4', states: null },
];

export const TREND_SERIES = [
  { key: 'Handover records', color: '#1D7AFC' },
  { key: 'Lifecycle events', color: '#8F7EE7' },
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

// Dot colour for an event in the timeline, by what kind of event it is.
export function getEventDotColor(eventName) {
  const name = String(eventName ?? '');

  if (/CHANGES_REQUESTED|FAILED|CONFLICT/.test(name)) return '#E2483D';
  if (/PROMOTED|COMPLETED|REVIEWED|SYNCHRONIZED|SYNCED/.test(name)) return '#22A06B';
  if (/CAPTURE_REQUEST/.test(name)) return '#8F7EE7';
  if (/CREATED|REVISED|UPDATED/.test(name)) return '#1D7AFC';
  return '#8590A2';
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
