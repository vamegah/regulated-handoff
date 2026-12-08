import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildSynchronizationDiff,
  decodeStorageText,
  extractConfluenceSection,
  getSyncOperationId,
} from '../../src/domain/confluence-sync.js';
import { renderHandoverPageBody } from '../../src/domain/confluence-content.js';

function makeRecord(overrides = {}) {
  return {
    issueKey: 'REG-42',
    capturedBy: 'expert-1',
    capturedAt: '2026-12-04T12:00:00.000Z',
    verificationStatus: 'unverified',
    sections: {
      decisionRationale: 'Selected after bench testing.',
      failureRisk: 'The assembly may overheat.',
      mitigation: 'Monitor temperature during operation.',
      verificationEvidence: 'See TEST-42.',
      outstandingKnowledge: 'Check the assembly before a new run.',
    },
    confluence: { regulationTags: ['ISO 14971'] },
    ...overrides,
  };
}

test('decodeStorageText decodes generated storage markup and entities', () => {
  const decoded = decodeStorageText(
    '<p>A &amp; B<br/>C&nbsp;D</p><p>&lt;unsafe&gt; &quot;x&quot; &#39;z&#39;</p>'
  );

  assert.equal(decoded, 'A & B\nC D\n<unsafe> "x" \'z\'');
});

test('extractConfluenceSection reads a named paragraph and handles escaped title syntax', () => {
  const body = '<h2>2. Failure (risk) [special]</h2><p>Current &amp; known<br/>second line</p>';

  assert.equal(
    extractConfluenceSection(body, '2. Failure (risk) [special]'),
    'Current & known\nsecond line'
  );
  assert.equal(extractConfluenceSection(body, 'Missing section'), '');
  assert.equal(extractConfluenceSection(null, 'Missing section'), '');
});

test('buildSynchronizationDiff reports no changes when a draft matches the record', () => {
  const record = makeRecord();
  const body = renderHandoverPageBody(record, record.confluence.regulationTags);
  const diff = buildSynchronizationDiff(record, {
    body: { storage: { value: body } },
  });

  assert.deepEqual(diff.changedSections, []);
  assert.deepEqual(diff.changes, []);
  assert.equal(diff.bodyChanged, false);
  assert.equal(diff.desiredBody, body);
  assert.equal(diff.currentBody, body);
});

test('buildSynchronizationDiff reports changed sections and proposed content', () => {
  const record = makeRecord();
  const currentBody = renderHandoverPageBody(record, record.confluence.regulationTags)
    .replace('The assembly may overheat.', 'The assembly overheated once.');
  const diff = buildSynchronizationDiff(record, {
    body: { storage: { value: currentBody } },
  });

  assert.equal(diff.bodyChanged, true);
  assert.deepEqual(diff.changedSections, ['failureRisk']);
  assert.deepEqual(diff.changes, [{
    section: 'failureRisk',
    title: '2. Failure and risk',
    current: 'The assembly overheated once.',
    proposed: 'The assembly may overheat.',
  }]);
  assert.ok(diff.desiredBody.includes('The assembly may overheat.'));
});

test('buildSynchronizationDiff catches metadata changes even when sections match', () => {
  const record = makeRecord();
  const currentBody = renderHandoverPageBody(record, record.confluence.regulationTags)
    .replace('2026-12-04T12:00:00.000Z', '2026-12-03T12:00:00.000Z');
  const diff = buildSynchronizationDiff(record, {
    body: { storage: { value: currentBody } },
  });

  assert.deepEqual(diff.changedSections, []);
  assert.equal(diff.bodyChanged, true);
});

test('getSyncOperationId is deterministic for a record version and actor', () => {
  assert.equal(
    getSyncOperationId('REG-42', 4, 'expert-1'),
    'handover-sync:REG-42:4:expert-1'
  );
  assert.equal(
    getSyncOperationId('REG-42', 4, 'expert-1'),
    getSyncOperationId('REG-42', 4, 'expert-1')
  );
  assert.notEqual(
    getSyncOperationId('REG-42', 4, 'expert-1'),
    getSyncOperationId('REG-42', 5, 'expert-1')
  );
});

test('page text comparison ignores Confluence reformatting', async () => {
  const { normalizeStorageForComparison: text } = await import('../../src/domain/confluence-sync.js');
  const sent = '<h1>Expert Handover \u2014 CLSD-6</h1>\n    <p>It has not been\n      independently verified.<br/>Second line</p>\n    <hr/>';
  const stored = '<h1>Expert Handover &mdash; CLSD-6</h1><p>It has not been independently verified.<br />Second&nbsp;line</p><hr />';

  assert.equal(text(sent), text(stored));
  assert.equal(text('<p>&#8212; &#x2014;</p>'), '\u2014 \u2014');
});

test('page text comparison still sees every real change', async () => {
  const { normalizeStorageForComparison: text } = await import('../../src/domain/confluence-sync.js');
  const base = '<h2>4. Verification evidence</h2><p>See SYNTH-VAL-004.</p><p><strong>Captured at:</strong> 2026-12-05</p>';

  assert.notEqual(text(base), text(base.replace('SYNTH-VAL-004', 'SYNTH-VAL-005')));
  assert.notEqual(text(base), text(base.replace('2026-12-05', '2026-12-06')));
  // A paragraph split is a different page, not formatting.
  assert.notEqual(text('<p>a b</p>'), text('<p>a</p><p>b</p>'));
  assert.equal(text(undefined), '');
});
