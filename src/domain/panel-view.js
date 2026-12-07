// Text shown by the issue panel, kept out of the UI Kit file so it can be
// tested under Node (UI Kit components cannot render there).

import { TRIGGER_MANUAL_PANEL } from './capture-request.js';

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
    requested: isPending || Boolean(record),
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
