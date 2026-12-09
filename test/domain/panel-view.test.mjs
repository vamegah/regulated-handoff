import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildActivityFeed,
  countAnsweredSections,
  describeAgentStatus,
  describeArtifacts,
  describeExpertRecord,
  describeHandoverStage,
  describePendingRequest,
  describeProgressChart,
  describeStepStatus,
  formatRelativeTime,
  formatTimestamp,
  getSectionStatus,
  HANDOVER_FIELDS,
  humanizeEventName,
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

test('a pending request keeps the interview as the current step', () => {
  // Seen live: the tracker showed the interview as done while it was only
  // requested. It is done once answers are saved.
  const stage = describeHandoverStage(null, { status: 'pending' });

  assert.deepEqual(stage.status, { label: 'Interview pending', appearance: 'moved' });
  assert.deepEqual(stepStatuses(stage).slice(0, 2), ['requested:current', 'captured:unvisited']);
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

// ---- Section rows, sidebar status, artifacts and activity ----

test('the five fields match the stored sections in order', async () => {
  const { HANDOVER_SECTIONS } = await import('../../src/domain/handover.js');

  assert.deepEqual(HANDOVER_FIELDS.map((field) => field.name), [...HANDOVER_SECTIONS]);
});

test('a section is answered, in progress or not started', () => {
  assert.equal(getSectionStatus('', '').key, 'not-started');
  assert.equal(getSectionStatus('Saved text', '   ').key, 'not-started');
  assert.equal(getSectionStatus('', 'Typed but not saved').key, 'in-progress');
  assert.equal(getSectionStatus('Old', 'New').key, 'in-progress');
  assert.equal(getSectionStatus('Same text', ' Same text ').key, 'answered');
  assert.equal(getSectionStatus(undefined, undefined).label, 'Not started');
});

test('section status icons and colours exist in the installed UI Kit', async () => {
  const fs = await import('node:fs');
  const icons = fs.readFileSync(new URL('../../node_modules/@atlaskit/forge-react-types/dist/types/components/__generated__/IconProps.codegen.d.ts', import.meta.url), 'utf8');
  const theme = fs.readFileSync(new URL('../../node_modules/@atlaskit/tokens/dist/esm/artifacts/themes/atlassian-light.js', import.meta.url), 'utf8');

  for (const status of [getSectionStatus('', ''), getSectionStatus('', 'x'), getSectionStatus('x', 'x')]) {
    assert.ok(icons.includes(`'${status.icon}'`), status.icon);
    const css = `--ds-${status.iconColor.replace(/^color\./, '').replace(/\./g, '-')}:`;
    assert.ok(theme.includes(css), status.iconColor);
  }
});

test('answered sections are counted from saved text only', () => {
  assert.equal(countAnsweredSections({ decisionRationale: 'a', failureRisk: ' ', mitigation: 'b' }), 2);
  assert.equal(countAnsweredSections(undefined), 0);
});

test('the agent status follows the record and the pending request', () => {
  const cases = [
    [null, null, 'Not started', 'default'],
    [null, { status: 'pending', requestedAt: '2026-12-06T02:43:00.000Z' }, 'Interview pending', 'moved'],
    [{ recordType: 'expert-handover-draft', capturedAt: '2026-12-06T03:00:00.000Z' }, null, 'Draft saved', 'new'],
    [{ recordType: 'expert-handover', reviewStatus: 'pending-human-review', capturedAt: '2026-12-05T04:01:00.000Z' }, null, 'Waiting for review', 'inprogress'],
    [{ recordType: 'expert-handover', reviewStatus: 'changes-requested', lastReview: { reviewedAt: '2026-12-06T00:00:00.000Z' } }, null, 'Changes requested', 'removed'],
    [{ recordType: 'expert-handover', reviewStatus: 'reviewed', lastReview: { reviewedAt: '2026-12-06T00:00:00.000Z' } }, null, 'Reviewed', 'success'],
  ];

  for (const [record, pending, label, appearance] of cases) {
    const status = describeAgentStatus(record, pending);
    assert.equal(status.label, label);
    assert.equal(status.appearance, appearance);
  }

  assert.equal(describeAgentStatus(null, { status: 'pending', requestedAt: '2026-12-06T02:43:00.000Z' }).time, '2026-12-06 02:43 UTC');
  assert.equal(describeAgentStatus(null, null).time, null);
});

test('the agent status carries the raw time of the event it reports', () => {
  assert.equal(describeAgentStatus(null, { status: 'pending', requestedAt: '2026-12-06T02:43:00.000Z' }).at, '2026-12-06T02:43:00.000Z');
  assert.equal(describeAgentStatus({ recordType: 'expert-handover-draft', capturedAt: '2026-12-06T03:00:00.000Z' }, null).at, '2026-12-06T03:00:00.000Z');
  assert.equal(describeAgentStatus({ recordType: 'expert-handover', lastRevisedAt: '2026-12-07T01:00:00.000Z', capturedAt: '2026-12-05T01:00:00.000Z' }, null).at, '2026-12-07T01:00:00.000Z');
  assert.equal(describeAgentStatus({ recordType: 'expert-handover', reviewStatus: 'reviewed', lastReview: { reviewedAt: '2026-12-08T00:00:00.000Z' } }, null).at, '2026-12-08T00:00:00.000Z');
  assert.equal(describeAgentStatus(null, null).at, null);
});

test('relative times read as minutes, hours and days, and fall back to UTC after 30 days', () => {
  const now = Date.parse('2026-12-08T12:00:00.000Z');
  const ago = (ms) => new Date(now - ms).toISOString();
  const minute = 60 * 1000;
  assert.equal(formatRelativeTime(ago(10 * 1000), now), 'just now');
  assert.equal(formatRelativeTime(ago(2 * minute), now), '2 min ago');
  assert.equal(formatRelativeTime(ago(59 * minute), now), '59 min ago');
  assert.equal(formatRelativeTime(ago(60 * minute), now), '1 h ago');
  assert.equal(formatRelativeTime(ago(23 * 60 * minute), now), '23 h ago');
  assert.equal(formatRelativeTime(ago(24 * 60 * minute), now), '1 day ago');
  assert.equal(formatRelativeTime(ago(5 * 24 * 60 * minute), now), '5 days ago');
  assert.equal(formatRelativeTime('2026-10-01T04:01:33.409Z', now), '2026-10-01 04:01 UTC');
});

test('a time in the future or a missing time is handled, not shown as junk', () => {
  const now = Date.parse('2026-12-08T12:00:00.000Z');
  assert.equal(formatRelativeTime('2026-12-08T12:00:30.000Z', now), 'just now');
  for (const value of [undefined, null, '', 'not a date', 42]) {
    assert.equal(formatRelativeTime(value, now), 'Not available', String(value));
  }
});

test('artifacts report the Confluence draft and the record without inventing links', () => {
  const [confluence, record] = describeArtifacts({
    recordType: 'expert-handover',
    version: 2,
    confluence: { pageId: '91001', webUrl: '/wiki/spaces/TEST/pages/91001' },
  });

  assert.deepEqual([confluence.status, confluence.href], ['Linked', '/wiki/spaces/TEST/pages/91001']);
  assert.deepEqual([record.status, record.appearance], ['Version 2', 'success']);

  const none = describeArtifacts(null);
  assert.deepEqual(none.map((item) => item.status), ['Not created', 'Not created']);
  assert.equal(none[0].href, null);

  // Only same-site relative links are used.
  assert.equal(describeArtifacts({ recordType: 'expert-handover-draft', confluence: { pageId: '1', webUrl: 'https://evil.example/x' } })[0].href, null);
  assert.equal(describeArtifacts({ recordType: 'expert-handover-draft' })[1].status, 'Draft');
});

test('event names read as plain words', () => {
  assert.equal(humanizeEventName('CAPTURE_REQUEST_CREATED'), 'Capture request created');
  assert.equal(humanizeEventName('DRAFT_PROMOTED_TO_EXPERT'), 'Draft promoted to expert');
  assert.equal(humanizeEventName(''), 'Lifecycle event');
});

test('the activity feed merges both audit lists, newest first, and drops bad times', () => {
  const feed = buildActivityFeed(
    {
      audit: [
        { event: 'DRAFT_CREATED', actor: 'a', timestamp: '2026-12-05T03:19:00.000Z' },
        { event: 'DRAFT_PROMOTED_TO_EXPERT', actor: 'a', timestamp: '2026-12-05T04:01:00.000Z' },
        { event: 'BROKEN', timestamp: 'never' },
      ],
    },
    { audit: [{ event: 'CAPTURE_REQUEST_CREATED', actor: 'b', timestamp: '2026-12-05T02:38:00.000Z' }] },
    5
  );

  assert.deepEqual(feed.map((item) => item.title), [
    'Draft promoted to expert', 'Draft created', 'Capture request created',
  ]);
  assert.equal(feed[0].time, '2026-12-05 04:01 UTC');
  assert.equal(feed[2].actor, 'b');
  assert.equal(buildActivityFeed(null, null).length, 0);
  assert.equal(buildActivityFeed({ audit: Array.from({ length: 9 }, (_, i) => ({ event: 'X', timestamp: `2026-12-0${i + 1}T00:00:00.000Z` })) }, null, 5).length, 5);
});

test('the panel links a draft saved with a link relative to /wiki', () => {
  // CLSD-6 on the demo site: saved before the /wiki fix, so the panel showed
  // the artifact name without a link.
  const [confluence] = describeArtifacts({
    recordType: 'expert-handover',
    version: 5,
    confluence: {
      pageId: '5570562',
      webUrl: '/pages/resumedraft.action?draftId=5570562&draftShareId=e4620529',
    },
  });

  assert.equal(confluence.href, '/wiki/pages/resumedraft.action?draftId=5570562&draftShareId=e4620529');
});

test('the progress donut shows answered and unanswered sections and drops empty slices', () => {
  assert.deepEqual(describeProgressChart(2, 5).data, [
    { label: 'Answered', count: 2 },
    { label: 'Not answered', count: 3 },
  ]);
  assert.equal(describeProgressChart(2, 5).summary, '2/5');
  assert.deepEqual(describeProgressChart(0, 5).data, [{ label: 'Not answered', count: 5 }]);
  assert.deepEqual(describeProgressChart(5, 5).data, [{ label: 'Answered', count: 5 }]);
  // Out-of-range counts are clamped, not drawn.
  assert.deepEqual(describeProgressChart(9, 5).data, [{ label: 'Answered', count: 5 }]);
  assert.deepEqual(describeProgressChart(-1, 5).data, [{ label: 'Not answered', count: 5 }]);
  // Every slice has a colour.
  const palette = describeProgressChart(2, 5).palette.map((entry) => entry.key);
  for (const slice of describeProgressChart(2, 5).data) assert.ok(palette.includes(slice.label));
});

test('progress steps read as done, current or not started with valid tag appearances', () => {
  assert.deepEqual(describeStepStatus('visited'), { label: 'Done', appearance: 'success' });
  assert.deepEqual(describeStepStatus('current'), { label: 'Current', appearance: 'inprogress' });
  assert.deepEqual(describeStepStatus('unvisited'), { label: 'Not started', appearance: 'default' });
  assert.deepEqual(describeStepStatus(undefined), { label: 'Not started', appearance: 'default' });
});
