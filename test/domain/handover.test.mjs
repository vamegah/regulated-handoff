import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculateVerificationStatus,
  HANDOVER_SECTIONS,
  normalizeEvidenceAssessments,
  normalizeSections,
  validateDraftPromotion,
  validateIssueKey,
} from '../../src/domain/handover.js';

function makeSections(value = 'answer') {
  return Object.fromEntries(
    HANDOVER_SECTIONS.map((section) => [section, value])
  );
}

function makeEvidence(section, overrides = {}) {
  return {
    section,
    reference: `TEST-${section}`,
    title: `Evidence for ${section}`,
    assessment: 'supports',
    inspected: true,
    inspectionNotes: 'Inspected the evidence and confirmed the recorded result.',
    ...overrides,
  };
}

test('validateIssueKey trims valid Jira keys and rejects invalid values', () => {
  assert.equal(validateIssueKey('  REG_1-42  '), 'REG_1-42');

  for (const invalid of [
    '',
    'reg-42',
    '42-REG',
    'REG-',
    'REG-1/other',
    null,
    42,
  ]) {
    assert.throws(() => validateIssueKey(invalid), /valid Jira issue key/);
  }
});

test('normalizeSections requires and trims all five sections', () => {
  const payload = makeSections('  confirmed answer  ');
  const sections = normalizeSections(payload);

  assert.deepEqual(Object.keys(sections), HANDOVER_SECTIONS);
  assert.deepEqual(Object.values(sections), Array(5).fill('confirmed answer'));
});

test('normalizeSections accepts exact per-section and combined limits', () => {
  const maximumSection = makeSections('x');
  maximumSection.decisionRationale = 'x'.repeat(4000);

  assert.equal(
    normalizeSections(maximumSection).decisionRationale.length,
    4000
  );

  const exactCombinedLimit = Object.fromEntries(
    HANDOVER_SECTIONS.map((section) => [section, 'x'.repeat(2400)])
  );
  assert.equal(
    Object.values(normalizeSections(exactCombinedLimit))
      .reduce((total, value) => total + value.length, 0),
    12000
  );
});

test('normalizeSections rejects missing, blank, non-string, and oversized answers', () => {
  assert.throws(
    () => normalizeSections({ ...makeSections(), mitigation: '  ' }),
    /mitigation response is required/
  );
  assert.throws(
    () => normalizeSections({ ...makeSections(), failureRisk: 7 }),
    /failureRisk response is required/
  );
  assert.throws(
    () => normalizeSections({ ...makeSections(), verificationEvidence: 'x'.repeat(4001) }),
    /4,000 character limit/
  );

  const overCombinedLimit = Object.fromEntries(
    HANDOVER_SECTIONS.map((section) => [section, 'x'.repeat(2401)])
  );
  assert.throws(
    () => normalizeSections(overCombinedLimit),
    /combined handover responses exceed/
  );
});

test('validateDraftPromotion accepts only the draft timestamp shown to the expert', () => {
  const timestamp = '2026-12-04T12:00:00.000Z';
  const draft = {
    recordType: 'expert-handover-draft',
    capturedAt: timestamp,
  };

  assert.deepEqual(validateDraftPromotion(null, ''), {
    promotedFromDraft: false,
  });
  assert.deepEqual(validateDraftPromotion(draft, timestamp), {
    promotedFromDraft: true,
  });
  assert.throws(
    () => validateDraftPromotion(draft, ''),
    /capturedAt value/
  );
  assert.throws(
    () => validateDraftPromotion(draft, '2026-12-03T12:00:00.000Z'),
    /changed since it was retrieved/
  );
  assert.throws(
    () => validateDraftPromotion(null, timestamp),
    /no draft currently exists/
  );
  assert.throws(
    () => validateDraftPromotion({ recordType: 'unknown' }, ''),
    /unsupported record type/
  );
});

test('validateDraftPromotion distinguishes changed/disappeared records after lock acquisition', () => {
  const draft = {
    recordType: 'expert-handover-draft',
    capturedAt: 'old-timestamp',
  };

  assert.throws(
    () => validateDraftPromotion(draft, 'new-timestamp', { phase: 'after-lock' }),
    /draft changed during capture/
  );
  assert.throws(
    () => validateDraftPromotion(null, 'old-timestamp', { phase: 'after-lock' }),
    /draft disappeared before promotion/
  );
  assert.throws(
    () => validateDraftPromotion({ recordType: 'unknown' }, '', { phase: 'after-lock' }),
    /record changed during capture/
  );
});

test('normalizeEvidenceAssessments accepts and normalizes inspected evidence', () => {
  const result = normalizeEvidenceAssessments(
    JSON.stringify([makeEvidence('failureRisk', {
      reference: '  TEST-9  ',
      title: '  Failure analysis  ',
      inspectionNotes: '  Checked conditions and results.  ',
    })]),
    'account-1',
    '2026-12-04T12:00:00.000Z'
  );

  assert.deepEqual(result, [{
    section: 'failureRisk',
    reference: 'TEST-9',
    title: 'Failure analysis',
    assessment: 'supports',
    inspected: true,
    inspectionNotes: 'Checked conditions and results.',
    reviewedBy: 'account-1',
    reviewedAt: '2026-12-04T12:00:00.000Z',
  }]);
});

test('normalizeEvidenceAssessments treats blank input as no assessments', () => {
  assert.deepEqual(normalizeEvidenceAssessments('', 'account-1', 'now'), []);
  assert.deepEqual(normalizeEvidenceAssessments(null, 'account-1', 'now'), []);
});

test('normalizeEvidenceAssessments rejects malformed arrays and unsupported sections', () => {
  assert.throws(
    () => normalizeEvidenceAssessments('{', 'account-1', 'now'),
    /valid JSON array/
  );
  assert.throws(
    () => normalizeEvidenceAssessments('{"section":"failureRisk"}', 'account-1', 'now'),
    /must be a JSON array/
  );
  assert.throws(
    () => normalizeEvidenceAssessments(JSON.stringify([makeEvidence('audit')]), 'account-1', 'now'),
    /invalid section/
  );
  assert.throws(
    () => normalizeEvidenceAssessments(JSON.stringify(Array(26).fill(makeEvidence('failureRisk'))), 'account-1', 'now'),
    /maximum of 25/
  );
});

test('normalizeEvidenceAssessments enforces inspection, content, and length constraints', () => {
  const invalidAssessments = [
    makeEvidence('failureRisk', { inspected: false }),
    makeEvidence('failureRisk', { inspectionNotes: 'too short' }),
    makeEvidence('failureRisk', { inspectionNotes: 'x'.repeat(2001) }),
    makeEvidence('failureRisk', { reference: '' }),
    makeEvidence('failureRisk', { reference: 'x'.repeat(1001) }),
    makeEvidence('failureRisk', { title: '' }),
    makeEvidence('failureRisk', { title: 'x'.repeat(301) }),
    makeEvidence('failureRisk', { assessment: 'approved' }),
  ];

  for (const assessment of invalidAssessments) {
    assert.throws(
      () => normalizeEvidenceAssessments(JSON.stringify([assessment]), 'account-1', 'now')
    );
  }
});

test('calculateVerificationStatus distinguishes unverified, partial, and full coverage', () => {
  assert.equal(calculateVerificationStatus([]), 'unverified');
  assert.equal(
    calculateVerificationStatus([makeEvidence('failureRisk')]),
    'evidence-partially-verified'
  );
  assert.equal(
    calculateVerificationStatus(HANDOVER_SECTIONS.map((section) => makeEvidence(section))),
    'evidence-verified'
  );
});

test('contradictory or uninspected evidence prevents full verification', () => {
  const completeSupport = HANDOVER_SECTIONS.map((section) => makeEvidence(section));
  const contradiction = makeEvidence('failureRisk', {
    assessment: 'does-not-support',
  });
  const uninspected = makeEvidence('failureRisk', { inspected: false });

  assert.equal(
    calculateVerificationStatus([...completeSupport, contradiction]),
    'evidence-partially-verified'
  );
  assert.equal(
    calculateVerificationStatus([contradiction]),
    'unverified'
  );
  assert.equal(
    calculateVerificationStatus([uninspected]),
    'unverified'
  );
});

test('partial and not-assessed evidence do not count as supported sections', () => {
  assert.equal(
    calculateVerificationStatus([
      makeEvidence('failureRisk', { assessment: 'partially-supports' }),
      makeEvidence('mitigation', { assessment: 'not-assessed' }),
    ]),
    'unverified'
  );
});
