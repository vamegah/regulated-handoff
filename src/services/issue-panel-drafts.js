import {
  buildDraftRecord,
  DRAFT_RECORD_TYPE,
  getDraftSaveConflict,
} from '../domain/draft.js';
import {
  readIssueProperty,
  writeIssueProperty,
} from './jira-issue-properties.js';

export const EXPERT_RECORD_TYPE = 'expert-handover';

export function getIssuePanelRecordAccess(record) {
  const isEditableDraft = record?.recordType === DRAFT_RECORD_TYPE;
  const hasExpertRecord = record?.recordType === EXPERT_RECORD_TYPE;
  const hasUnknownRecord = Boolean(record) && !isEditableDraft && !hasExpertRecord;

  return {
    isEditableDraft,
    hasExpertRecord,
    hasUnknownRecord,
    isLocked: hasExpertRecord || hasUnknownRecord,
  };
}

export async function saveIssuePanelDraft({
  requestJira,
  issueKey,
  accountId,
  form,
  existingRecord,
  capturedAt,
  propertyKey,
}) {
  if (!issueKey) {
    throw new Error('The Jira issue key is missing.');
  }

  if (getIssuePanelRecordAccess(existingRecord).isLocked) {
    throw new Error('This handover record is protected from modification.');
  }

  const latestRecord = await readIssueProperty(requestJira, issueKey, propertyKey);
  const conflict = getDraftSaveConflict(existingRecord, latestRecord);

  if (conflict) {
    return { saved: false, conflict, latestRecord };
  }

  const record = buildDraftRecord({
    issueKey,
    accountId,
    form,
    existingRecord,
    capturedAt,
  });

  await writeIssueProperty(requestJira, issueKey, propertyKey, record);
  return { saved: true, record };
}
