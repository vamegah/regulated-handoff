
import { randomUUID } from 'node:crypto';
import { kvs, WhereConditions } from '@forge/kvs';

// All operational events use this prefix so they can be queried
// efficiently for one Jira project without scanning unrelated projects.
const EVENT_PREFIX = 'handover-ops#';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

const ALLOWED_EVENT_TYPES = [
    'operation-started',
    'operation-succeeded',
    'operation-failed',
    'operation-partial',
    'operation-retried',
    'operation-conflict',
    'operation-blocked',
];

const ALLOWED_OUTCOMES = [
    'started',
    'succeeded',
    'failed',
    'partial',
    'retried',
    'conflict',
    'blocked',
];

// Only allow operational metadata. Never store expert answers,
// evidence contents, credentials, request bodies, or response bodies.
export function normalizeDetails(details = {}) {
    const normalized = {};

    if (typeof details.stage === 'string') {
        normalized.stage = details.stage.slice(0, 100);
    }

    if (typeof details.errorCode === 'string') {
        normalized.errorCode = details.errorCode.slice(0, 100);
    }

    if (Number.isInteger(details.httpStatus)) {
        normalized.httpStatus = details.httpStatus;
    }

    if (typeof details.retryable === 'boolean') {
        normalized.retryable = details.retryable;
    }

    if (typeof details.reconciliationRequired === 'boolean') {
        normalized.reconciliationRequired =
            details.reconciliationRequired;
    }

    if (Number.isInteger(details.attempt)) {
        normalized.attempt = details.attempt;
    }

    if (typeof details.conflictType === 'string') {
        normalized.conflictType = details.conflictType.slice(0, 100);
    }

    return normalized;
}

export function validateProjectKey(projectKey) {
    if (
        typeof projectKey !== 'string' ||
        !/^[A-Z][A-Z0-9_]*$/.test(projectKey)
    ) {
        throw new Error('A valid Jira project key is required.');
    }

    return projectKey;
}

// The adapter can be instantiated with fake storage and a fixed clock in
// tests. Production uses Forge KVS and the Forge query conditions below.
export function createOperationalEventService({
    storage = kvs,
    whereConditions = WhereConditions,
    clock = () => new Date(),
    idFactory = randomUUID,
    logger = console,
} = {}) {
    // Append one immutable operational event. A telemetry failure must not
    // turn a successful handover operation into a failure.
    async function recordOperationalEvent({
        projectKey,
        issueKey = null,
        operation,
        eventType,
        outcome,
        operationId,
        actor = null,
        recordVersion = null,
        details = {},
    }) {
        try {
            const safeProjectKey = validateProjectKey(projectKey);

            if (!ALLOWED_EVENT_TYPES.includes(eventType)) {
                throw new Error('Unsupported operational event type.');
            }

            if (!ALLOWED_OUTCOMES.includes(outcome)) {
                throw new Error('Unsupported operational outcome.');
            }

            if (
                typeof operation !== 'string' ||
                !/^[a-z0-9-]{2,80}$/.test(operation)
            ) {
                throw new Error('Invalid operational name.');
            }

            if (
                issueKey !== null &&
                (
                    typeof issueKey !== 'string' ||
                    !new RegExp(`^${safeProjectKey}-\\d+$`).test(issueKey)
                )
            ) {
                throw new Error('Invalid Jira issue key for operational event.');
            }

            const now = clock();
            const timestamp = now.toISOString();
            const eventId = idFactory();

            // Reverse the timestamp so lexicographical key ordering places
            // the newest events first in a normal ascending KVS query.
            const reverseTimestamp = String(
                9999999999999 - now.getTime()
            ).padStart(13, '0');

            const key =
                `${EVENT_PREFIX}${safeProjectKey}#` +
                `${reverseTimestamp}#${eventId}`;

            const event = {
                schemaVersion: 1,
                eventId,
                operationId: String(operationId || eventId).slice(0, 150),
                projectKey: safeProjectKey,
                issueKey,
                operation,
                eventType,
                outcome,
                actor: actor ? String(actor).slice(0, 255) : null,
                timestamp,
                recordVersion:
                    Number.isInteger(recordVersion) ? recordVersion : null,
                details: normalizeDetails(details),
            };

            // FAIL_IF_EXISTS prevents an accidental overwrite of an earlier event.
            await storage.set(key, event, {
                keyPolicy: 'FAIL_IF_EXISTS',
            });

            return {
                recorded: true,
                eventId,
                timestamp,
            };
        } catch (error) {
            // Keep the operational journal independent of the main transaction.
            logger.error(
                'Operational event could not be persisted:',
                error?.message || 'Unknown storage error'
            );

            return {
                recorded: false,
                reason: 'storage-write-failed',
            };
        }
    }

    // KVS queries are eventually consistent. Callers must not treat this
    // feed as the authoritative source for a handover's current state.
    async function listProjectOperationalEvents(
        projectKey,
        { cursor = null, limit = DEFAULT_PAGE_SIZE } = {}
    ) {
        const safeProjectKey = validateProjectKey(projectKey);
        const safeLimit = Number.isInteger(limit)
            ? Math.min(Math.max(limit, 1), MAX_PAGE_SIZE)
            : DEFAULT_PAGE_SIZE;
        const prefix = `${EVENT_PREFIX}${safeProjectKey}#`;

        let query = storage
            .query()
            .where('key', whereConditions.beginsWith(prefix))
            .limit(safeLimit);

        // The cursor is opaque and is never interpreted as an event key or
        // used to authorize access.
        if (typeof cursor === 'string' && cursor.length > 0) {
            query = query.cursor(cursor);
        }

        const page = await query.getMany();
        const events = (page.results || [])
            .map((item) => item.value)
            .filter(Boolean);

        return {
            projectKey: safeProjectKey,
            events,
            hasMore: Boolean(page.nextCursor),
            nextCursor: page.nextCursor || null,
            consistency: 'eventually-consistent',
            limit: safeLimit,
            retrievedAt: clock().toISOString(),
        };
    }

    return {
        recordOperationalEvent,
        listProjectOperationalEvents,
    };
}

const forgeOperationalEventService = createOperationalEventService();

export const recordOperationalEvent =
    forgeOperationalEventService.recordOperationalEvent;

export const listProjectOperationalEvents =
    forgeOperationalEventService.listProjectOperationalEvents;
