import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createOperationalEventService,
  EVENT_RETENTION_DAYS,
  isWithinRetention,
  validateProjectKey,
} from '../../src/services/operational-events.js';

function createFakeStorage(initialEntries = []) {
  const entries = [...initialEntries];
  const queryState = {};

  const storage = {
    entries,
    queryState,
    async set(key, value, options) {
      if (entries.some((entry) => entry.key === key)) {
        throw new Error('duplicate key');
      }
      entries.push({ key, value, options });
    },
    query() {
      const state = {
        prefix: '',
        limit: 25,
        cursor: null,
      };

      return {
        where(field, condition) {
          queryState.field = field;
          state.prefix = condition.prefix;
          queryState.prefix = state.prefix;
          return this;
        },
        limit(value) {
          state.limit = value;
          queryState.limit = value;
          return this;
        },
        cursor(value) {
          state.cursor = value;
          queryState.cursor = value;
          return this;
        },
        async getMany() {
          const matching = entries
            .filter((entry) => entry.key.startsWith(state.prefix))
            .sort((a, b) => a.key.localeCompare(b.key));
          const start = state.cursor
            ? Number(state.cursor.replace('offset:', ''))
            : 0;
          const results = matching.slice(start, start + state.limit);
          const next = start + results.length;

          return {
            results,
            nextCursor: next < matching.length ? `offset:${next}` : null,
          };
        },
      };
    },
  };

  return storage;
}

function makeService(storage = createFakeStorage(), overrides = {}) {
  return {
    storage,
    service: createOperationalEventService({
      storage,
      whereConditions: {
        beginsWith: (prefix) => ({ prefix }),
      },
      clock: () => new Date('2026-12-04T12:00:00.000Z'),
      idFactory: () => 'event-id-1',
      logger: { error() {} },
      ...overrides,
    }),
  };
}

function eventInput(overrides = {}) {
  return {
    projectKey: 'REG',
    issueKey: 'REG-42',
    operation: 'confluence-sync',
    eventType: 'operation-partial',
    outcome: 'partial',
    operationId: 'operation-42',
    actor: 'account-1',
    recordVersion: 3,
    details: {
      stage: 'jira-metadata-update',
      retryable: true,
      reconciliationRequired: true,
      answer: 'private expert statement',
      requestBody: 'secret request body',
    },
    ...overrides,
  };
}

test('validateProjectKey accepts Jira project keys and rejects unsafe values', () => {
  assert.equal(validateProjectKey('REG_1'), 'REG_1');

  for (const invalid of ['', 'reg', 'REG-1', 'REG/1', null]) {
    assert.throws(() => validateProjectKey(invalid), /valid Jira project key/);
  }
});

test('recordOperationalEvent writes immutable, allowlisted metadata', async () => {
  const { storage, service } = makeService();
  const result = await service.recordOperationalEvent(eventInput());

  assert.deepEqual(result, {
    recorded: true,
    eventId: 'event-id-1',
    timestamp: '2026-12-04T12:00:00.000Z',
  });
  assert.equal(storage.entries.length, 1);

  const saved = storage.entries[0];
  assert.match(saved.key, /^handover-ops#REG#/);
  assert.deepEqual(saved.options, {
    keyPolicy: 'FAIL_IF_EXISTS',
    ttl: { value: 365, unit: 'DAYS' },
  });
  assert.deepEqual(saved.value.details, {
    stage: 'jira-metadata-update',
    retryable: true,
    reconciliationRequired: true,
  });
  assert.equal(saved.value.projectKey, 'REG');
  assert.equal(saved.value.issueKey, 'REG-42');
  assert.equal(saved.value.recordVersion, 3);
  assert.ok(!JSON.stringify(saved.value).includes('private expert statement'));
  assert.ok(!JSON.stringify(saved.value).includes('secret request body'));
});

test('recordOperationalEvent rejects invalid data without writing it', async () => {
  const { storage, service } = makeService();
  const result = await service.recordOperationalEvent(eventInput({
    issueKey: 'OTHER-42',
  }));

  assert.deepEqual(result, {
    recorded: false,
    reason: 'storage-write-failed',
  });
  assert.equal(storage.entries.length, 0);
});

test('event-store failure is non-fatal to the calling operation', async () => {
  let logged = false;
  const storage = createFakeStorage();
  storage.set = async () => {
    throw new Error('storage unavailable');
  };
  const { service } = makeService(storage, {
    logger: { error() { logged = true; } },
  });

  const result = await service.recordOperationalEvent(eventInput());

  assert.deepEqual(result, {
    recorded: false,
    reason: 'storage-write-failed',
  });
  assert.equal(logged, true);
});

test('listProjectOperationalEvents isolates project prefixes and paginates', async () => {
  const storage = createFakeStorage([
    { key: 'handover-ops#REG#3#event-a', value: { eventId: 'a', projectKey: 'REG' } },
    { key: 'handover-ops#REG#2#event-b', value: { eventId: 'b', projectKey: 'REG' } },
    { key: 'handover-ops#OTHER#1#event-c', value: { eventId: 'c', projectKey: 'OTHER' } },
  ]);
  const { service } = makeService(storage);

  const firstPage = await service.listProjectOperationalEvents('REG', { limit: 1 });
  assert.deepEqual(firstPage.events.map((event) => event.projectKey), ['REG']);
  assert.equal(firstPage.events.length, 1);
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.nextCursor, 'offset:1');
  assert.equal(firstPage.consistency, 'eventually-consistent');
  assert.equal(storage.queryState.prefix, 'handover-ops#REG#');

  const secondPage = await service.listProjectOperationalEvents('REG', {
    limit: 1,
    cursor: firstPage.nextCursor,
  });
  assert.equal(secondPage.events.length, 1);
  assert.equal(secondPage.hasMore, false);
  assert.equal(secondPage.nextCursor, null);
  assert.equal(storage.queryState.cursor, 'offset:1');
});

test('listProjectOperationalEvents clamps page size and ignores empty cursors', async () => {
  const { service, storage } = makeService();

  const small = await service.listProjectOperationalEvents('REG', { limit: 0, cursor: '' });
  assert.equal(small.limit, 1);
  assert.equal(storage.queryState.cursor, undefined);

  const large = await service.listProjectOperationalEvents('REG', { limit: 500 });
  assert.equal(large.limit, 100);
  assert.equal(storage.queryState.limit, 100);
});

// ---- Retention ----

const NOW = new Date('2026-12-04T12:00:00.000Z');

function storedEvent(key, timestamp) {
  return {
    key: `handover-ops#REG#${key}`,
    value: { eventId: key, projectKey: 'REG', timestamp },
  };
}

test('events are kept for 365 days, within Forge\'s one-year TTL limit', () => {
  assert.equal(EVENT_RETENTION_DAYS, 365);
  assert.ok(EVENT_RETENTION_DAYS <= 365, 'Forge rejects a TTL longer than one year');
});

test('every event is written with the retention TTL', async () => {
  const { storage, service } = makeService();

  await service.recordOperationalEvent(eventInput({ eventType: 'operation-started', outcome: 'started' }));

  assert.deepEqual(storage.entries[0].options.ttl, { value: 365, unit: 'DAYS' });
});

test('the retention window ends exactly 365 days after the event', () => {
  const day = 24 * 60 * 60 * 1000;

  assert.equal(isWithinRetention({ timestamp: new Date(NOW - 365 * day).toISOString() }, NOW), true);
  assert.equal(isWithinRetention({ timestamp: new Date(NOW - 365 * day - 1000).toISOString() }, NOW), false);
  assert.equal(isWithinRetention({ timestamp: NOW.toISOString() }, NOW), true);
});

test('an event with an unreadable timestamp stays visible', () => {
  for (const timestamp of [undefined, '', 'not a date']) {
    assert.equal(isWithinRetention({ timestamp }, NOW), true, String(timestamp));
  }
});

test('the feed hides events Forge has not yet deleted after they expired', async () => {
  // Forge deletes expired data up to 48 hours late, so an expired event can
  // still be returned by a query.
  const storage = createFakeStorage([
    storedEvent('1-recent', '2026-12-01T00:00:00.000Z'),
    storedEvent('2-last-day', '2025-12-05T00:00:00.000Z'),
    storedEvent('3-expired', '2025-12-03T00:00:00.000Z'),
    storedEvent('4-legacy-no-ttl', '2024-06-01T00:00:00.000Z'),
  ]);
  const { service } = makeService(storage);

  const page = await service.listProjectOperationalEvents('REG');

  assert.deepEqual(page.events.map((event) => event.eventId), ['1-recent', '2-last-day']);
  assert.equal(page.retrievedAt, NOW.toISOString());
});
