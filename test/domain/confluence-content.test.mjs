import assert from 'node:assert/strict';
import test from 'node:test';

import {
  normalizeRegulationTags,
  renderHandoverPageBody,
  toSiteConfluencePath,
  validatePageId,
  validateSpaceId,
} from '../../src/domain/confluence-content.js';

function makeRecord(overrides = {}) {
  return {
    issueKey: 'REG-42',
    capturedBy: 'account-1',
    capturedAt: '2026-12-04T12:00:00.000Z',
    verificationStatus: 'unverified',
    sections: {
      decisionRationale: 'The selected design was tested.',
      failureRisk: 'Failure can occur if the sensor is disconnected.',
      mitigation: 'The operator checks the connection before startup.',
      verificationEvidence: 'See TEST-42 for the recorded result.',
      outstandingKnowledge: 'The incoming owner should review TEST-42.',
    },
    ...overrides,
  };
}

test('renderHandoverPageBody includes the five sections and draft boundary', () => {
  const body = renderHandoverPageBody(makeRecord());

  for (const heading of [
    '1. Decision rationale',
    '2. Failure and risk',
    '3. Mitigation',
    '4. Verification evidence',
    '5. Outstanding knowledge',
  ]) {
    assert.ok(body.includes(heading), `missing ${heading}`);
  }

  assert.match(body, /Draft — pending human review/);
  assert.match(body, /not been\s+independently verified or approved/);
  assert.match(body, /Regulation references:<\/strong> Not specified/);
});

test('renderHandoverPageBody escapes expert text and regulation tags', () => {
  const body = renderHandoverPageBody(makeRecord({
    issueKey: 'REG-42<&',
    capturedBy: 'user"<&',
    sections: {
      ...makeRecord().sections,
      failureRisk: '<script>alert("x")</script> & more\nsecond line',
    },
  }), '<ISO 14971>, ISO 26262 & internal');

  assert.ok(body.includes('REG-42&lt;&amp;'));
  assert.ok(body.includes('user&quot;&lt;&amp;'));
  assert.ok(body.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; more<br/>second line'));
  assert.ok(body.includes('&lt;ISO 14971&gt;, ISO 26262 &amp; internal'));
  assert.ok(!body.includes('<script>'));
});

test('renderHandoverPageBody rejects records without issue identity or sections', () => {
  assert.throws(
    () => renderHandoverPageBody({ issueKey: 'REG-42' }),
    /valid handover record/
  );
  assert.throws(
    () => renderHandoverPageBody({ sections: {} }),
    /valid handover record/
  );
});

test('normalizeRegulationTags trims, removes duplicates, limits length and count', () => {
  const longTag = 'X'.repeat(100);
  const tags = normalizeRegulationTags(
    ` ISO 14971, ,ISO 26262,ISO 14971,${longTag},T1,T2,T3,T4,T5,T6,T7,T8,T9,T10 `
  );

  assert.equal(tags.length, 10);
  assert.deepEqual(tags.slice(0, 3), ['ISO 14971', 'ISO 26262', 'X'.repeat(80)]);
  assert.equal(tags[9], 'T7');
  assert.deepEqual(normalizeRegulationTags(' , , '), []);
});

test('space and page ID validators accept numeric IDs and reject unsafe paths', () => {
  assert.equal(validateSpaceId('  123 '), '123');
  assert.equal(validatePageId(456), '456');

  for (const invalid of ['', 'ABC', '../12', '1?expand=body', null]) {
    assert.throws(() => validateSpaceId(invalid), /numeric Confluence space ID/);
    assert.throws(() => validatePageId(invalid), /numeric Confluence page ID/);
  }
});

test('Confluence links are turned into same-site /wiki paths', () => {
  // The value stored for CLSD-6 on the demo site: relative to /wiki.
  assert.equal(
    toSiteConfluencePath('/pages/resumedraft.action?draftId=5570562&draftShareId=e4620529'),
    '/wiki/pages/resumedraft.action?draftId=5570562&draftShareId=e4620529'
  );
  assert.equal(toSiteConfluencePath('/spaces/QMS/pages/456/Title'), '/wiki/spaces/QMS/pages/456/Title');
  // Already prefixed: unchanged.
  assert.equal(toSiteConfluencePath('/wiki/spaces/QMS/pages/456'), '/wiki/spaces/QMS/pages/456');
  assert.equal(toSiteConfluencePath('  /wiki/x  '), '/wiki/x');
});

test('anything that is not a same-site path is rejected', () => {
  for (const value of [
    undefined, null, '', 42,
    'https://evil.example/wiki/x',
    '//evil.example/x',
    'javascript:alert(1)',
    'wiki/spaces/QMS',
  ]) {
    assert.equal(toSiteConfluencePath(value), null, String(value));
  }
});
