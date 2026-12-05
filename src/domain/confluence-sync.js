import { renderHandoverPageBody } from './confluence-content.js';

export const SYNC_SECTIONS = Object.freeze([
  { key: 'decisionRationale', title: '1. Decision rationale' },
  { key: 'failureRisk', title: '2. Failure and risk' },
  { key: 'mitigation', title: '3. Mitigation' },
  { key: 'verificationEvidence', title: '4. Verification evidence' },
  { key: 'outstandingKnowledge', title: '5. Outstanding knowledge' },
]);

export function decodeStorageText(value) {
  return String(value ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

export function extractConfluenceSection(storageBody, title) {
  const escapedTitle = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expression = new RegExp(
    `<h2>\\s*${escapedTitle}\\s*<\\/h2>\\s*<p>([\\s\\S]*?)<\\/p>`,
    'i'
  );
  const match = String(storageBody ?? '').match(expression);

  return match ? decodeStorageText(match[1]) : '';
}

export function buildSynchronizationDiff(record, page) {
  const tags = record.confluence?.regulationTags ?? [];
  const desiredBody = renderHandoverPageBody(record, tags);
  const currentBody = page.body?.storage?.value ?? '';

  const changes = SYNC_SECTIONS
    .map((section) => {
      const current = extractConfluenceSection(currentBody, section.title);
      const proposed = String(record.sections?.[section.key] ?? '').trim();

      if (current === proposed) {
        return null;
      }

      return {
        section: section.key,
        title: section.title,
        current,
        proposed,
      };
    })
    .filter(Boolean);

  // Full-body comparison also catches metadata changes such as capture time,
  // verification status, and record status.
  const bodyChanged = currentBody !== desiredBody;

  return {
    desiredBody,
    currentBody,
    changes,
    changedSections: changes.map((item) => item.section),
    bodyChanged,
  };
}

export function getSyncOperationId(issueKey, recordVersion, actor) {
  // Deterministic IDs make a retry recognizable if the Confluence update
  // succeeded but the Jira metadata write failed.
  return ['handover-sync', issueKey, recordVersion, actor].join(':');
}
