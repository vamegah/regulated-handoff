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
