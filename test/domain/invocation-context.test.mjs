import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getInvokingAccountId,
  normalizeInvocationContext,
} from '../../src/domain/invocation-context.js';
import {
  executeTrackedOperation,
  previewHandoverRecovery,
  previewHandoverSync,
  queryExpertContext,
} from '../../src/index.js';

// The context Forge passes to a Rovo action handler. Until this fix every
// action read context.accountId and rejected this shape.
const rovoContext = {
  installContext: 'ari:cloud:jira::site/synthetic',
  principal: { accountId: 'expert-1' },
};

const quietLogger = { error() {}, warn() {}, log() {} };

test('the Rovo principal is the invoking user', () => {
  assert.equal(getInvokingAccountId(rovoContext), 'expert-1');
});

test('the resolver shape still works', () => {
  assert.equal(getInvokingAccountId({ accountId: 'viewer-1' }), 'viewer-1');
});

test('principal wins when both shapes are present', () => {
  assert.equal(
    getInvokingAccountId({ principal: { accountId: 'expert-1' }, accountId: 'other' }),
    'expert-1'
  );
});

test('during impersonation the impersonated user acts, not the admin', () => {
  assert.equal(
    getInvokingAccountId({ principal: { accountId: 'expert-1' }, actorAccountId: 'admin-9' }),
    'expert-1'
  );
});

test('missing or malformed identities return null', () => {
  for (const context of [undefined, null, {}, { principal: {} }, { principal: { accountId: '' } }, { accountId: 42 }]) {
    assert.equal(getInvokingAccountId(context), null, JSON.stringify(context));
  }
});

test('the account ID is never read from the action payload', () => {
  // Rovo fills payload inputs from the conversation, so they are untrusted.
  assert.equal(getInvokingAccountId({ payload: { accountId: 'attacker' } }), null);
});

test('normalizing adds accountId and keeps the other fields', () => {
  const normalized = normalizeInvocationContext(rovoContext);

  assert.equal(normalized.accountId, 'expert-1');
  assert.equal(normalized.installContext, rovoContext.installContext);
  assert.equal(rovoContext.accountId, undefined, 'the original context is not changed');
});

test('normalizing a context without a user leaves it unchanged', () => {
  const empty = {};
  assert.equal(normalizeInvocationContext(empty), empty);
  assert.equal(normalizeInvocationContext(undefined), undefined);
});

test('query-expert-context accepts the Rovo context shape', async () => {
  const result = await queryExpertContext(
    { issueKey: 'REG-5' },
    rovoContext,
    {
      logger: quietLogger,
      readProperty: async () => null,
      readIssueClassification: async () => ({ issueTypeName: 'Hazard', labels: ['iso-14971'] }),
    }
  );

  assert.equal(result.success, true);
  assert.equal(result.interviewProfile.profileId, 'iso-14971');
});

test('the preview actions accept the Rovo context shape', async () => {
  // A missing record is a normal outcome; the point is that the user is
  // identified, so the "unable to identify" error must not appear.
  for (const action of [previewHandoverSync, previewHandoverRecovery]) {
    const result = await action(
      { issueKey: 'REG-5' },
      rovoContext,
      { logger: quietLogger, readProperty: async () => null }
    );

    assert.doesNotMatch(String(result.message), /invoking Atlassian user/, action.name);
  }
});

test('tracked mutations record the Rovo principal as the actor', async () => {
  const events = [];
  let seenContext;

  await executeTrackedOperation({
    payload: { issueKey: 'REG-5' },
    context: rovoContext,
    operation: 'expert-capture',
    implementation: async (_payload, context) => {
      seenContext = context;
      return { success: true };
    },
  }, {
    idFactory: () => 'op-1',
    logger: quietLogger,
    recordOperationalEvent: async (event) => { events.push(event); },
  });

  assert.equal(seenContext.accountId, 'expert-1');
  assert.deepEqual(events.map((event) => event.actor), ['expert-1', 'expert-1']);
});

test('a Rovo call with no principal is still rejected', async () => {
  const result = await queryExpertContext(
    { issueKey: 'REG-5' },
    { installContext: 'ari:cloud:jira::site/synthetic' },
    { logger: quietLogger, readProperty: async () => null }
  );

  assert.equal(result.success, false);
  assert.match(result.message, /invoking Atlassian user/);
});
