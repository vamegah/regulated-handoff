// Text shown by the issue panel, kept out of the UI Kit file so it can be
// tested under Node (UI Kit components cannot render there).

import { TRIGGER_MANUAL_PANEL } from './capture-request.js';
import { getEventDotToken } from './governance-overview.js';
import { toSiteConfluencePath } from './confluence-content.js';

// The five handover sections as shown in the issue panel and the sidebar.
// `description` is the standard question; the panel shows the tailored
// question from the interview profile instead when one applies.
export const HANDOVER_FIELDS = [
  {
    name: 'decisionRationale',
    label: 'Decision rationale',
    description: 'Why was the current design, implementation, or approach chosen?',
  },
  {
    name: 'failureRisk',
    label: 'Failure and risk',
    description: 'What failure modes, hazards, or operational risks have been identified?',
  },
  {
    name: 'mitigation',
    label: 'Mitigation and workaround',
    description: 'What workaround or mitigation is currently in place? Include limitations.',
  },
  {
    name: 'verificationEvidence',
    label: 'Verification evidence',
    description: 'Which tests, measurements, or validation records support the mitigation?',
  },
  {
    name: 'outstandingKnowledge',
    label: 'Outstanding knowledge',
    description: 'What should the incoming owner know before changing or approving this work?',
  },
];

// The Rovo agent declared in manifest.yml, opened by the "Open Rovo Agent"
// buttons. A contract test keeps these equal to the manifest.
export const ROVO_AGENT = {
  key: 'expert-handover-agent',
  name: 'Expert Handover',
};

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Status of one section: answered (saved), in progress (typed but not
// saved), or not started (empty). Icons and colours are UI Kit values.
export function getSectionStatus(savedValue, currentValue) {
  const current = trimmed(currentValue);

  if (!current) {
    return { key: 'not-started', label: 'Not started', icon: 'radio', iconColor: 'color.icon.subtle' };
  }

  if (current !== trimmed(savedValue)) {
    return { key: 'in-progress', label: 'In progress', icon: 'edit', iconColor: 'color.icon.information' };
  }

  return { key: 'answered', label: 'Answered', icon: 'check-circle', iconColor: 'color.icon.success' };
}

// How many of the five sections have saved text.
export function countAnsweredSections(sections) {
  return HANDOVER_FIELDS.filter((field) => trimmed(sections?.[field.name])).length;
}

// What the Expert Handover agent is waiting for, for the sidebar.
// `appearance` is a UI Kit Lozenge appearance.
export function describeAgentStatus(record, pendingCapture) {
  const recordType = record?.recordType;

  if (recordType === 'expert-handover') {
    if (record.reviewStatus === 'reviewed') {
      return {
        label: 'Reviewed',
        appearance: 'success',
        detail: 'An independent review is recorded.',
        time: formatTimestamp(record.lastReview?.reviewedAt),
        at: record.lastReview?.reviewedAt ?? null,
      };
    }

    if (record.reviewStatus === 'changes-requested') {
      return {
        label: 'Changes requested',
        appearance: 'removed',
        detail: 'The reviewer asked for a revision.',
        time: formatTimestamp(record.lastReview?.reviewedAt),
        at: record.lastReview?.reviewedAt ?? null,
      };
    }

    return {
      label: 'Waiting for review',
      appearance: 'inprogress',
      detail: 'The expert record is saved. An independent reviewer is next.',
      time: formatTimestamp(record.lastRevisedAt || record.capturedAt),
      at: record.lastRevisedAt || record.capturedAt || null,
    };
  }

  if (recordType === 'expert-handover-draft') {
    return {
      label: 'Draft saved',
      appearance: 'new',
      detail: 'A draft exists. The agent confirms it with the expert.',
      time: formatTimestamp(record.capturedAt),
      at: record.capturedAt ?? null,
    };
  }

  if (pendingCapture?.status === 'pending') {
    return {
      label: 'Interview pending',
      appearance: 'moved',
      detail: 'Waiting for the expert to start the interview in Rovo.',
      time: formatTimestamp(pendingCapture.requestedAt),
      at: pendingCapture.requestedAt ?? null,
    };
  }

  return {
    label: 'Not started',
    appearance: 'default',
    detail: 'No interview has been requested yet.',
    time: null,
    at: null,
  };
}

// The two things a handover produces, for the sidebar.
export function describeArtifacts(record) {
  const recordType = record?.recordType;
  const pageId = record?.confluence?.pageId;
  let recordStatus = { status: 'Not created', appearance: 'default' };

  if (recordType === 'expert-handover') {
    recordStatus = {
      status: Number.isInteger(record.version) ? `Version ${record.version}` : 'Saved',
      appearance: 'success',
    };
  } else if (recordType === 'expert-handover-draft') {
    recordStatus = { status: 'Draft', appearance: 'new' };
  } else if (record) {
    recordStatus = { status: 'Unrecognised', appearance: 'removed' };
  }

  return [
    {
      key: 'confluence',
      label: 'Handover draft (Confluence)',
      status: pageId ? 'Linked' : 'Not created',
      appearance: pageId ? 'success' : 'default',
      // A same-site Confluence path. Records saved before this fix hold the
      // link without its /wiki prefix, so it is added here too.
      href: pageId ? toSiteConfluencePath(record.confluence.webUrl) : null,
    },
    { key: 'record', label: 'Expert interview record', ...recordStatus, href: null },
  ];
}

// "CAPTURE_REQUEST_CREATED" becomes "Capture request created".
export function humanizeEventName(name) {
  const words = String(name ?? '').toLowerCase().split('_').filter(Boolean);

  if (words.length === 0) return 'Lifecycle event';

  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// The latest lifecycle events on this issue, newest first, from the record's
// audit list and the interview request's audit list.
export function buildActivityFeed(record, pendingCapture, limit = 5) {
  const entries = [
    ...(Array.isArray(record?.audit) ? record.audit : []),
    ...(Array.isArray(pendingCapture?.audit) ? pendingCapture.audit : []),
  ].filter((item) => !Number.isNaN(Date.parse(item?.timestamp)));

  return entries
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, limit)
    .map((item, index) => ({
      key: `${item.event}-${item.timestamp}-${index}`,
      title: humanizeEventName(item.event),
      actor: typeof item.actor === 'string' && item.actor ? item.actor : null,
      time: formatTimestamp(item.timestamp),
      token: getEventDotToken(item.event),
    }));
}

// Format an ISO timestamp as "2026-12-05 04:01 UTC". UTC keeps the value the
// same for every viewer, which matters when people compare audit times.
export function formatTimestamp(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'Not available';
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Not available';
  }

  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

// "5 min ago" for recent times, so a reader sees how fresh a status is. Older
// than 30 days falls back to the exact UTC time. `now` is a parameter so the
// result can be tested.
export function formatRelativeTime(value, now = Date.now()) {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;

  if (Number.isNaN(time)) {
    return 'Not available';
  }

  const seconds = Math.round((now - time) / 1000);

  // A time slightly in the future (clock difference) reads as just now.
  if (seconds < 60) return 'just now';

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'} ago`;

  return formatTimestamp(value);
}

// Describe a pending interview request according to how it was created.
// The Jira trigger and the panel button write the same request shape but a
// different `trigger`, and the panel must not claim a workflow change that
// did not happen.
export function describePendingRequest(request) {
  const startedFromPanel = request?.trigger === TRIGGER_MANUAL_PANEL;

  return {
    heading: 'Expert handover interview pending',
    reason: startedFromPanel
      ? 'An interview was started from this panel. An expert knowledge interview is required.'
      : 'Jira detected that this issue entered the Handover status. An expert knowledge interview is required.',
    nextStep: 'Open Rovo and select the Expert Handover agent to begin the five-section interview.',
    timeLabel: startedFromPanel ? 'Started' : 'Detected',
    time: formatTimestamp(request?.requestedAt),
  };
}

// The four steps shown in the panel's progress tracker, in the order the
// agent normally runs them: interview, save, Confluence draft, review.
const HANDOVER_STEPS = [
  { id: 'requested', label: 'Interview' },
  { id: 'captured', label: 'Captured' },
  { id: 'confluence', label: 'Confluence draft' },
  { id: 'reviewed', label: 'Reviewed' },
];

// Work out the status tag and progress steps from the stored data.
// `appearance` is a UI Kit Lozenge appearance:
// default | inprogress | moved | new | removed | success.
//
// Each step is marked done from the stored facts, not from the step order,
// so a record reviewed before its Confluence draft exists is shown as it is.
// The first step that is not done is the current one.
export function describeHandoverStage(record, pendingCapture) {
  const recordType = record?.recordType;
  const isExpertRecord = recordType === 'expert-handover';
  const isDraft = recordType === 'expert-handover-draft';

  // An unknown record is protected from editing; show no progress for it.
  if (record && !isExpertRecord && !isDraft) {
    return {
      status: { label: 'Unrecognised record', appearance: 'removed' },
      steps: [],
    };
  }

  const isPending = pendingCapture?.status === 'pending';
  const done = {
    // The interview is done once answers exist. A pending request means it
    // has been asked for but not held, so the interview step is current.
    requested: Boolean(record),
    captured: isExpertRecord,
    confluence: Boolean(record?.confluence?.pageId),
    reviewed: isExpertRecord && record.reviewStatus === 'reviewed',
  };

  let currentAssigned = false;
  const steps = HANDOVER_STEPS.map(({ id, label }) => {
    if (done[id]) {
      return { id, label, percentageComplete: 100, status: 'visited' };
    }

    if (!currentAssigned) {
      currentAssigned = true;
      return { id, label, percentageComplete: 0, status: 'current' };
    }

    return { id, label, percentageComplete: 0, status: 'unvisited' };
  });

  let status;

  if (isExpertRecord && record.reviewStatus === 'reviewed') {
    status = { label: 'Reviewed', appearance: 'success' };
  } else if (isExpertRecord && record.reviewStatus === 'changes-requested') {
    status = { label: 'Changes requested', appearance: 'removed' };
  } else if (isExpertRecord) {
    status = { label: 'Awaiting review', appearance: 'inprogress' };
  } else if (isDraft) {
    status = { label: 'Draft', appearance: 'new' };
  } else if (isPending) {
    status = { label: 'Interview pending', appearance: 'moved' };
  } else {
    status = { label: 'Not started', appearance: 'default' };
  }

  return { status, steps };
}

// Data for the donut in the progress card: answered and not-answered
// sections. A slice of zero is left out so the chart never draws an empty
// arc. The colours are chart values (the UI Kit chart takes hex colours in
// colorPalette, not tokens); the governance page uses the same green.
export function describeProgressChart(answered, total) {
  const whole = Math.max(0, Math.trunc(total) || 0);
  const done = Math.min(Math.max(0, Math.trunc(answered) || 0), whole);

  return {
    data: [
      { label: 'Answered', count: done },
      { label: 'Not answered', count: whole - done },
    ].filter((slice) => slice.count > 0),
    palette: [
      { key: 'Answered', value: '#22A06B' },
      { key: 'Not answered', value: '#DCDFE4' },
    ],
    summary: `${done}/${whole}`,
  };
}

// Label and Lozenge appearance for a progress-tracker step, in the details
// dialog.
export function describeStepStatus(status) {
  if (status === 'visited') return { label: 'Done', appearance: 'success' };
  if (status === 'current') return { label: 'Current', appearance: 'inprogress' };
  return { label: 'Not started', appearance: 'default' };
}

// Split stored text into paragraphs. UI Kit's Text does not keep line
// breaks, so each paragraph is rendered as its own Text.
export function splitParagraphs(value) {
  return String(value ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

// Plain-language labels for the stored status codes.
const REVIEW_STATUS_LABELS = {
  'pending-human-review': 'Waiting for independent review',
  reviewed: 'Reviewed',
  'changes-requested': 'Changes requested',
};

const VERIFICATION_STATUS_LABELS = {
  unverified: 'Unverified',
  'evidence-partially-verified': 'Evidence partly verified',
  'evidence-verified': 'Evidence verified (not a regulatory approval)',
};

// Summary lines for an existing expert record. Unknown codes are shown as
// stored rather than hidden, so nothing is misreported.
export function describeExpertRecord(record) {
  const review = record?.reviewStatus;
  const verification = record?.verificationStatus;

  return {
    version: Number.isInteger(record?.version) ? String(record.version) : 'Not available',
    reviewStatus: REVIEW_STATUS_LABELS[review] ?? (review || 'Not specified'),
    verificationStatus: VERIFICATION_STATUS_LABELS[verification] ?? (verification || 'Not specified'),
    capturedAt: formatTimestamp(record?.capturedAt),
    hasConfluenceDraft: Boolean(record?.confluence?.pageId),
  };
}
