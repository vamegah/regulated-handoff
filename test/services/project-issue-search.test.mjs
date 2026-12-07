import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ISSUE_SEARCH_MAX_PAGES,
  ISSUE_SEARCH_PAGE_SIZE,
  searchProjectIssues,
} from '../../src/services/project-issue-search.js';

function response(body, { ok = true, status = 200, text = '' } = {}) {
  return {
    ok,
    status,
    async json() { return body; },
    async text() { return text; },
  };
}

test('searchProjectIssues requests only dashboard fields and requested properties', async () => {
  let request;
  const result = await searchProjectIssues('REG', async (path, options) => {
    request = { path, options };
    return response({ issues: [{ key: 'REG-1' }], isLast: true });
  });

  const body = JSON.parse(request.options.body);
  assert.equal(request.path, '/rest/api/3/search/jql');
  assert.equal(request.options.method, 'POST');
  assert.equal(body.jql, 'project = "REG" ORDER BY updated DESC');
  assert.equal(body.maxResults, ISSUE_SEARCH_PAGE_SIZE);
  assert.deepEqual(body.fields, ['summary', 'status', 'updated', 'labels']);
  assert.deepEqual(body.properties, [
    'regulated-handoff-context.record.v1',
    'regulated-handoff-context.capture.v1',
  ]);
  assert.deepEqual(result, {
    issues: [{ key: 'REG-1' }],
    complete: true,
    pagesFetched: 1,
  });
});

test('searchProjectIssues follows continuation tokens until the final page', async () => {
  const requestBodies = [];
  const result = await searchProjectIssues('REG', async (_path, options) => {
    const body = JSON.parse(options.body);
    requestBodies.push(body);

    return requestBodies.length === 1
      ? response({ issues: [{ key: 'REG-1' }], nextPageToken: 'next-1' })
      : response({ issues: [{ key: 'REG-2' }], isLast: true });
  });

  assert.equal(requestBodies.length, 2);
  assert.equal(requestBodies[0].nextPageToken, undefined);
  assert.equal(requestBodies[1].nextPageToken, 'next-1');
  assert.deepEqual(result.issues.map((issue) => issue.key), ['REG-1', 'REG-2']);
  assert.equal(result.complete, true);
  assert.equal(result.pagesFetched, 2);
});

test('searchProjectIssues stops at 1,000 issues and flags incomplete results', async () => {
  let calls = 0;
  const result = await searchProjectIssues('REG', async () => {
    calls += 1;
    return response({
      issues: Array.from({ length: ISSUE_SEARCH_PAGE_SIZE }, (_, index) => ({
        key: `REG-${(calls - 1) * ISSUE_SEARCH_PAGE_SIZE + index + 1}`,
      })),
      nextPageToken: `page-${calls + 1}`,
    });
  });

  assert.equal(calls, ISSUE_SEARCH_MAX_PAGES);
  assert.equal(result.pagesFetched, ISSUE_SEARCH_MAX_PAGES);
  assert.equal(result.issues.length, ISSUE_SEARCH_PAGE_SIZE * ISSUE_SEARCH_MAX_PAGES);
  assert.equal(result.complete, false);
});

test('searchProjectIssues rejects invalid keys and missing request adapters', async () => {
  await assert.rejects(
    () => searchProjectIssues('REG" OR project IS NOT EMPTY', async () => {}),
    /valid Jira project key/
  );
  await assert.rejects(
    () => searchProjectIssues('REG', null),
    /request function is required/
  );
});

test('searchProjectIssues surfaces an API failure', async () => {
  await assert.rejects(
    () => searchProjectIssues('REG', async () => response(null, {
      ok: false,
      status: 403,
      text: 'Browse Projects permission required',
    })),
    /HTTP 403.*Browse Projects permission required/
  );
});
