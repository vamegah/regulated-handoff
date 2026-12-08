// Pure Confluence storage-format rendering and input normalization. Keeping
// this separate from REST calls lets tests check escaping and draft content.

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSection(title, value) {
  return `
    <h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(value).replace(/\n/g, '<br/>')}</p>
  `;
}

export function buildPageBody(record, regulationTags = []) {
  const sections = record.sections;

  const tagsHtml = regulationTags.length
    ? `<p><strong>Regulation references:</strong> ${regulationTags
      .map(escapeHtml)
      .join(', ')}</p>`
    : '<p><strong>Regulation references:</strong> Not specified</p>';

  return `
    <h1>Expert Handover — ${escapeHtml(record.issueKey)}</h1>

    <p><strong>Record status:</strong> Draft — pending human review</p>
    <p><strong>Verification status:</strong> ${escapeHtml(record.verificationStatus || 'unverified')
    }</p>
    <p><strong>Captured by account ID:</strong> ${escapeHtml(record.capturedBy)}</p>
    <p><strong>Captured at:</strong> ${escapeHtml(record.capturedAt)}</p>

    ${tagsHtml}

    <hr/>

    ${renderSection('1. Decision rationale', sections.decisionRationale)}
    ${renderSection('2. Failure and risk', sections.failureRisk)}
    ${renderSection('3. Mitigation', sections.mitigation)}
    ${renderSection('4. Verification evidence', sections.verificationEvidence)}
    ${renderSection('5. Outstanding knowledge', sections.outstandingKnowledge)}

    <hr/>

    <h2>Review and approval</h2>
    <p>
      This page contains expert-provided information. It has not been
      independently verified or approved by this application.
    </p>
    <p>
      An authorized reviewer must evaluate the statements, inspect the
      referenced evidence, and complete the applicable controlled review
      process before this information is treated as approved.
    </p>
  `;
}

// Confluence returns page links relative to its own base (`.../wiki`), for
// example `/pages/resumedraft.action?draftId=1` or `/spaces/QMS/pages/1`.
// Jira and Confluence share the site's host, so prefixing `/wiki` gives a
// same-site path that works from the Jira issue panel. Anything that is not
// a relative path (an absolute URL, `//host`, `javascript:`) is rejected, so
// a stored value can never send a user to another site.
export function toSiteConfluencePath(value) {
  if (typeof value !== 'string') return null;

  const path = value.trim();

  if (!path.startsWith('/') || path.startsWith('//')) return null;
  if (path === '/wiki' || path.startsWith('/wiki/')) return path;

  return `/wiki${path}`;
}

export function validateSpaceId(spaceId) {
  const value = String(spaceId ?? '').trim();

  if (!/^\d+$/.test(value)) {
    throw new Error('A valid numeric Confluence space ID is required.');
  }

  return value;
}

export function validatePageId(pageId) {
  const value = String(pageId ?? '').trim();

  if (!/^\d+$/.test(value)) {
    throw new Error('A valid numeric Confluence page ID is required.');
  }

  return value;
}

export function normalizeRegulationTags(value) {
  if (!value) return [];

  return [...new Set(
    String(value)
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => tag.slice(0, 80))
  )].slice(0, 10);
}

export function renderHandoverPageBody(record, regulationTags = []) {
  if (!record?.sections || !record?.issueKey) {
    throw new Error('A valid handover record is required to render the page.');
  }

  return buildPageBody(
    record,
    normalizeRegulationTags(regulationTags)
  );
}
