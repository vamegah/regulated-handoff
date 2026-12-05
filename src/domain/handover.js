// Pure handover validation and evidence rules. Keep these independent from
// Forge APIs so boundary behavior can be exercised without a tenant.

export const HANDOVER_SECTIONS = Object.freeze([
  'decisionRationale',
  'failureRisk',
  'mitigation',
  'verificationEvidence',
  'outstandingKnowledge',
]);

export const REVIEWABLE_SECTIONS = HANDOVER_SECTIONS;

// Validate issue keys before using them in Jira REST API paths.
export function validateIssueKey(issueKey) {
  if (
    typeof issueKey !== 'string' ||
    !/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey.trim())
  ) {
    throw new Error('A valid Jira issue key is required.');
  }

  return issueKey.trim();
}

// Validate and normalize interview answers. The backend enforces these
// limits even if the Rovo prompt asks the agent to keep responses concise.
export function normalizeSections(payload) {
  const sections = {};
  let totalCharacters = 0;

  for (const field of HANDOVER_SECTIONS) {
    const value = payload?.[field];

    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`The ${field} response is required.`);
    }

    const normalized = value.trim();

    if (normalized.length > 4000) {
      throw new Error(`${field} exceeds the 4,000 character limit.`);
    }

    totalCharacters += normalized.length;
    sections[field] = normalized;
  }

  if (totalCharacters > 12000) {
    throw new Error(
      'The combined handover responses exceed the 12,000 character limit.'
    );
  }

  return sections;
}

// Protect draft-to-expert promotion from stale or mismatched panel content.
// The post-lock phase has distinct messages for drafts that changed or
// disappeared while another invocation was processing the issue.
export function validateDraftPromotion(
  existingRecord,
  expectedDraftCapturedAt,
  { phase = 'before-lock' } = {}
) {
  const isDraft = existingRecord?.recordType === 'expert-handover-draft';
  const afterLock = phase === 'after-lock';

  if (existingRecord && !isDraft) {
    throw new Error(
      afterLock
        ? 'The existing record changed during capture. Promotion was stopped.'
        : 'The existing Jira property has an unsupported record type. Promotion was stopped to protect the data.'
    );
  }

  if (isDraft) {
    if (!expectedDraftCapturedAt) {
      throw new Error(
        'A draft exists. Retrieve its capturedAt value and provide it as expectedDraftCapturedAt before promoting it.'
      );
    }

    if (existingRecord.capturedAt !== expectedDraftCapturedAt) {
      throw new Error(
        afterLock
          ? 'The draft changed during capture. Retrieve and confirm the latest draft before retrying.'
          : 'The draft has changed since it was retrieved. Refresh the draft and confirm the latest version before promoting it.'
      );
    }

    return { promotedFromDraft: true };
  }

  if (expectedDraftCapturedAt) {
    throw new Error(
      afterLock
        ? 'The draft disappeared before promotion. No expert record was created.'
        : 'A draft timestamp was supplied, but no draft currently exists. Refresh the issue context before retrying.'
    );
  }

  return { promotedFromDraft: false };
}

// A reviewer must explicitly confirm inspection; a URL or document ID alone
// is not evidence that the referenced material was inspected.
export function normalizeEvidenceAssessments(value, reviewer, reviewedAt) {
  if (!value || !String(value).trim()) {
    return [];
  }

  let parsed;

  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('Evidence assessments must be a valid JSON array.');
  }

  if (!Array.isArray(parsed)) {
    throw new Error('Evidence assessments must be a JSON array.');
  }

  if (parsed.length > 25) {
    throw new Error(
      'A maximum of 25 evidence assessments is allowed per review.'
    );
  }

  const allowedAssessments = [
    'supports',
    'partially-supports',
    'does-not-support',
    'not-assessed',
  ];

  return parsed.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Evidence assessment ${index + 1} is invalid.`);
    }

    const section = String(item.section ?? '').trim();
    const reference = String(item.reference ?? '').trim();
    const title = String(item.title ?? '').trim();
    const assessment = String(item.assessment ?? '').trim();
    const inspectionNotes = String(item.inspectionNotes ?? '').trim();

    if (!REVIEWABLE_SECTIONS.includes(section)) {
      throw new Error(
        `Evidence assessment ${index + 1} references an invalid section.`
      );
    }

    if (!reference || reference.length > 1000) {
      throw new Error(
        `Evidence assessment ${index + 1} requires a valid evidence reference.`
      );
    }

    if (!title || title.length > 300) {
      throw new Error(
        `Evidence assessment ${index + 1} requires a title of 300 characters or fewer.`
      );
    }

    if (!allowedAssessments.includes(assessment)) {
      throw new Error(
        `Evidence assessment ${index + 1} has an unsupported assessment.`
      );
    }

    if (item.inspected !== true) {
      throw new Error(
        `Evidence assessment ${index + 1} must explicitly confirm that the reference was inspected.`
      );
    }

    if (!inspectionNotes || inspectionNotes.length < 10) {
      throw new Error(
        `Evidence assessment ${index + 1} requires meaningful inspection notes.`
      );
    }

    if (inspectionNotes.length > 2000) {
      throw new Error(
        `Evidence assessment ${index + 1} inspection notes exceed 2,000 characters.`
      );
    }

    return {
      section,
      reference,
      title,
      assessment,
      inspected: true,
      inspectionNotes,
      reviewedBy: reviewer,
      reviewedAt,
    };
  });
}

// This application-level status reflects evidence assessment coverage. It is
// not regulatory approval or a substitute for a controlled review process.
export function calculateVerificationStatus(evidenceAssessments) {
  if (!evidenceAssessments.length) {
    return 'unverified';
  }

  const hasContradictoryEvidence = evidenceAssessments.some(
    (item) => item.assessment === 'does-not-support'
  );

  const supportedSections = new Set(
    evidenceAssessments
      .filter((item) => (
        item.inspected === true &&
        item.assessment === 'supports'
      ))
      .map((item) => item.section)
  );

  if (
    !hasContradictoryEvidence &&
    REVIEWABLE_SECTIONS.every((section) =>
      supportedSections.has(section)
    )
  ) {
    return 'evidence-verified';
  }

  if (supportedSections.size > 0) {
    return 'evidence-partially-verified';
  }

  return 'unverified';
}
