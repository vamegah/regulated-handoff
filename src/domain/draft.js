import { HANDOVER_SECTIONS, validateIssueKey } from './handover.js';
import { MAX_RECORD_SIZE_BYTES } from './revision.js';

export const DRAFT_RECORD_TYPE = 'expert-handover-draft';
const MAX_SECTION_CHARACTERS = 4000;
const MAX_TOTAL_SECTION_CHARACTERS = 12000;

// Return a structured conflict so the issue panel can refresh its view and
// explain why the user's stale draft was not written.
export function getDraftSaveConflict(existingRecord, latestRecord) {
  if (latestRecord && latestRecord.recordType !== DRAFT_RECORD_TYPE) {
    return {
      code: 'protected-record',
      message: 'A protected handover record now exists. Your changes were not saved.',
    };
  }

  if (!existingRecord && latestRecord) {
    return {
      code: 'draft-created-elsewhere',
      message: 'A draft was created after this panel was opened. Refresh the issue before editing it.',
    };
  }

  if (
    existingRecord?.recordType === DRAFT_RECORD_TYPE &&
    latestRecord?.capturedAt !== existingRecord.capturedAt
  ) {
    return {
      code: 'draft-changed-elsewhere',
      message: 'This draft was updated elsewhere. Refresh the issue and review the latest draft before saving.',
    };
  }

  return null;
}

export function buildDraftRecord({
  issueKey,
  accountId,
  form,
  existingRecord = null,
  capturedAt,
}) {
  const validIssueKey = validateIssueKey(issueKey);

  if (!form || typeof form !== 'object' || !capturedAt) {
    throw new Error('Issue, draft responses, and capture time are required.');
  }

  const sections = {};
  let totalCharacters = 0;
  let hasContent = false;

  for (const field of HANDOVER_SECTIONS) {
    const value = form[field];

    if (typeof value !== 'string') {
      throw new Error(`The ${field} response must be text.`);
    }

    const normalized = value.trim();
    if (normalized.length > MAX_SECTION_CHARACTERS) {
      throw new Error(`${field} exceeds the 4,000 character limit.`);
    }

    totalCharacters += normalized.length;
    hasContent ||= normalized.length > 0;
    sections[field] = normalized;
  }

  if (!hasContent) {
    throw new Error('Enter at least one handover response before saving.');
  }

  if (existingRecord && existingRecord.recordType !== DRAFT_RECORD_TYPE) {
    throw new Error('A protected handover record cannot be edited as a draft.');
  }

  if (totalCharacters > MAX_TOTAL_SECTION_CHARACTERS) {
    throw new Error(
      'The combined handover responses exceed the 12,000 character limit.'
    );
  }

  const previousVersion = Number(existingRecord?.version || 0);
  if (!Number.isInteger(previousVersion) || previousVersion < 0) {
    throw new Error('The existing draft has an invalid version.');
  }

  const nextVersion = previousVersion + 1;
  const actor = accountId || null;
  const record = {
    schemaVersion: 1,
    recordType: DRAFT_RECORD_TYPE,
    status: 'draft',
    verificationStatus: 'unverified',
    issueKey: validIssueKey,
    version: nextVersion,
    createdAt: existingRecord?.createdAt || capturedAt,
    capturedBy: actor,
    capturedAt,
    updatedAt: capturedAt,
    source: 'jira-issue-panel',
    sections,
    audit: [
      ...(Array.isArray(existingRecord?.audit) ? existingRecord.audit : []),
      {
        event: existingRecord ? 'DRAFT_UPDATED' : 'DRAFT_CREATED',
        actor,
        timestamp: capturedAt,
        version: nextVersion,
      },
    ].slice(-50),
  };
  const recordSizeBytes = new TextEncoder()
    .encode(JSON.stringify(record))
    .length;

  if (recordSizeBytes > MAX_RECORD_SIZE_BYTES) {
    throw new Error(
      'The handover draft exceeds the safe Jira property size limit.'
    );
  }

  return record;
}
