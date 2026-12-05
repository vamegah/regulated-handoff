import assert from 'node:assert/strict';
import test from 'node:test';

import { readTextInputValue } from '../../src/domain/form-input.js';
import { buildDraftRecord } from '../../src/domain/draft.js';

test('a change event yields the typed text', () => {
  assert.equal(readTextInputValue({ target: { value: 'Chosen after bench tests.' } }), 'Chosen after bench tests.');
});

test('an empty string is real input and clears the field', () => {
  assert.equal(readTextInputValue({ target: { value: '' } }), '');
  assert.equal(readTextInputValue(''), '');
});

test('a plain string is accepted unchanged', () => {
  assert.equal(readTextInputValue('typed'), 'typed');
});

test('anything else returns null so the field keeps its value', () => {
  for (const input of [undefined, null, 42, {}, { target: {} }, { target: { value: 7 } }, ['a'], () => 'x']) {
    assert.equal(readTextInputValue(input), null, String(input));
  }
});

test('multi-line text and surrounding spaces are preserved', () => {
  const text = '  line one\nline two  ';
  assert.equal(readTextInputValue({ target: { value: text } }), text);
});

test('the event object itself never reaches a saved draft', () => {
  const event = { target: { value: 'Valid answer.' }, nativeEvent: {} };
  const text = readTextInputValue(event);

  // The old behavior stored the event; saving that must still be rejected.
  assert.throws(() => buildDraftRecord({
    issueKey: 'REG-1',
    accountId: 'expert-1',
    form: {
      decisionRationale: event,
      failureRisk: 'a',
      mitigation: 'b',
      verificationEvidence: 'c',
      outstandingKnowledge: 'd',
    },
    existingRecord: null,
    capturedAt: '2026-12-05T00:00:00.000Z',
  }), /must be text/);

  assert.equal(text, 'Valid answer.');
});
