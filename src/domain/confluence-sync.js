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

// Named entities Confluence may write in place of the characters the app
// sends. Numeric entities are decoded separately.
const NAMED_ENTITIES = {
  nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&',
  mdash: '\u2014', ndash: '\u2013', hellip: '\u2026',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201C', rdquo: '\u201D',
};

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (entity, name) => NAMED_ENTITIES[name.toLowerCase()] ?? entity);
}

// The page's visible text, one line per heading, paragraph or line break,
// with spacing collapsed. Confluence rewrites the storage HTML it saves
// (spacing, <br/> as <br />, entities), so comparing raw HTML reports a
// change on every sync and fails every post-update check. Comparing this
// text still catches every real change: a section answer, the capture time,
// the verification status, the regulation tags.
export function normalizeStorageForComparison(storageBody) {
  const text = String(storageBody ?? '')
    // Line breaks in the HTML source are plain spacing, as in a browser.
    // Collapse them first; only tags below start a new line.
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n---\n')
    .replace(/<\/(p|h[1-6]|li|div|tr|td|th|table|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, '');

  return decodeEntities(text)
    .replace(/\u00A0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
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

  // Whole-page text comparison also catches metadata changes such as the
  // capture time, verification status and record status.
  const bodyChanged =
    normalizeStorageForComparison(currentBody) !==
    normalizeStorageForComparison(desiredBody);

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
