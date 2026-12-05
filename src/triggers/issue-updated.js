
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';

import {
    recordOperationalEvent,
} from '../services/operational-events.js';
import {
    buildCaptureRequest,
    TRIGGER_STATUS_TRANSITION,
} from '../domain/capture-request.js';
import {
    getProjectKeyFromIssueKey,
    HANDOVER_STATUS_NAME,
    isHandoverTransition,
} from '../domain/issue-transition.js';

const HANDOVER_PROPERTY_KEY =
    'regulated-handoff-context.record.v1';

const CAPTURE_PROPERTY_KEY =
    'regulated-handoff-context.capture.v1';

/**
 * Read a Jira issue property as the Forge app.
 *
 * A 404 means the property does not exist.
 * Other failures must not be interpreted as missing data.
 */
async function readIssueProperty(
    issueKey,
    propertyKey,
    requestJira,
    routeBuilder,
    logger
) {
    const response = await requestJira(
        routeBuilder`/rest/api/3/issue/${issueKey}/properties/${propertyKey}`,
        {
            headers: {
                Accept: 'application/json',
            },
        }
    );

    if (response.status === 404) {
        return null;
    }

    if (!response.ok) {
        const details = await response.text();

        logger.error(
            'Jira property read failed:',
            propertyKey,
            response.status,
            details
        );

        throw new Error(
            `Unable to read Jira property. HTTP ${response.status}.`
        );
    }

    const result = await response.json();
    return result.value ?? null;
}

/**
 * Create the pending capture property.
 *
 * This property is separate from the actual expert handover record.
 */
async function createCaptureRequest(
    issueKey,
    request,
    requestJira,
    routeBuilder,
    logger
) {
    const response = await requestJira(
        routeBuilder`/rest/api/3/issue/${issueKey}/properties/${CAPTURE_PROPERTY_KEY}`,
        {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(request),
        }
    );

    if (!response.ok) {
        const details = await response.text();

        logger.error(
            'Capture request creation failed:',
            response.status,
            details
        );

        throw new Error(
            `Unable to create capture request. HTTP ${response.status}.`
        );
    }
}

/**
 * Recognize both existing record formats used by the app.
 */
function isExistingHandover(record) {
    return Boolean(
        record &&
        [
            'expert-handover',
            'expert-handover-draft',
        ].includes(record.recordType)
    );
}

/**
 * Persist one operational event.
 *
 * recordOperationalEvent handles its own storage errors, so monitoring
 * cannot interrupt the business operation.
 */
async function recordTriggerEvent(recordOperationalEvent, {
    projectKey,
    issueKey,
    operationId,
    actor,
    eventType,
    outcome,
    details,
}) {
    return recordOperationalEvent({
        projectKey,
        issueKey,
        operation: 'jira-handover-trigger',
        operationId,
        actor,
        eventType,
        outcome,
        details,
    });
}

/**
 * Jira issue-updated trigger.
 *
 * This function creates a pending capture request only.
 * It never creates expert answers or overwrites the handover record.
 *
 * Operational events record the trigger lifecycle without storing
 * expert answers, evidence contents, credentials, or Jira response bodies.
 */
export async function onIssueUpdated(event, dependencies = {}) {
    const storage = dependencies.storage ?? kvs;
    const requestJira = dependencies.requestJira ?? (
        (...args) => api.asApp().requestJira(...args)
    );
    const routeBuilder = dependencies.routeBuilder ?? route;
    const clock = dependencies.clock ?? (() => new Date());
    const idFactory = dependencies.idFactory ?? randomUUID;
    const logger = dependencies.logger ?? console;
    const recordEvent = dependencies.recordOperationalEvent ?? recordOperationalEvent;
    const issueKey = event?.issue?.key;
    const issueId = event?.issue?.id;

    if (!issueKey || !issueId) {
        logger.warn(
            'Issue update event did not contain an issue key and ID.'
        );

        return {
            ignored: true,
            reason: 'Missing issue identity',
        };
    }

    if (!isHandoverTransition(event)) {
        return {
            ignored: true,
            reason: 'Issue did not transition into Handover',
        };
    }

    const projectKey = getProjectKeyFromIssueKey(issueKey);

    if (!projectKey) {
        logger.warn(
            'Handover trigger received an invalid Jira issue key:',
            issueKey
        );

        return {
            ignored: true,
            reason: 'Invalid issue key',
        };
    }

    const operationId = idFactory();
    const actor = event?.atlassianId ?? null;

    logger.log(`Handover transition detected: ${issueKey}`);

    await recordTriggerEvent(recordEvent, {
        projectKey,
        issueKey,
        operationId,
        actor,
        eventType: 'operation-started',
        outcome: 'started',
        details: {
            stage: 'status-transition-detected',
        },
    });

    const recordBlocked = async (reason, stage) => {
        await recordTriggerEvent(recordEvent, {
            projectKey,
            issueKey,
            operationId,
            actor,
            eventType: 'operation-blocked',
            outcome: 'blocked',
            details: {
                stage,
                conflictType: reason,
            },
        });

        return {
            ignored: true,
            reason,
        };
    };

    let claimAcquired = false;
    const claimKey = `handover-capture:${issueId}`;

    try {
        // Check for an existing expert record before attempting a claim.
        const existingRecord = await readIssueProperty(
            issueKey,
            HANDOVER_PROPERTY_KEY,
            requestJira,
            routeBuilder,
            logger
        );

        if (isExistingHandover(existingRecord)) {
            logger.log(`Existing handover found for ${issueKey}.`);

            return await recordBlocked(
                'Existing handover record',
                'existing-record-check'
            );
        }

        // Check for an existing pending request.
        const existingRequest = await readIssueProperty(
            issueKey,
            CAPTURE_PROPERTY_KEY,
            requestJira,
            routeBuilder,
            logger
        );

        if (existingRequest) {
            logger.log(`Capture request already exists for ${issueKey}.`);

            return await recordBlocked(
                'Existing capture request',
                'existing-request-check'
            );
        }

        // Atomic claim: two concurrent events cannot both acquire this key.
        try {
            await storage.set(
                claimKey,
                {
                    issueId: String(issueId),
                    issueKey,
                    claimedAt: clock().toISOString(),
                },
                {
                    keyPolicy: 'FAIL_IF_EXISTS',
                    ttl: {
                        value: 10,
                        unit: 'MINUTES',
                    },
                }
            );

            claimAcquired = true;
        } catch (claimError) {
            // Another invocation may already have completed the request.
            const latestRecord = await readIssueProperty(
                issueKey,
                HANDOVER_PROPERTY_KEY,
                requestJira,
                routeBuilder,
                logger
            );

            if (isExistingHandover(latestRecord)) {
                return await recordBlocked(
                    'Handover already exists',
                    'claim-contention-record-check'
                );
            }

            const latestRequest = await readIssueProperty(
                issueKey,
                CAPTURE_PROPERTY_KEY,
                requestJira,
                routeBuilder,
                logger
            );

            if (latestRequest) {
                return await recordBlocked(
                    'Capture request already exists',
                    'claim-contention-request-check'
                );
            }

            logger.log(
                `Duplicate event claim rejected for ${issueKey}.`,
                claimError.message
            );

            return await recordBlocked(
                'Another event invocation is processing this issue',
                'atomic-claim-rejected'
            );
        }

        // Recheck both properties after acquiring the claim.
        const latestRecord = await readIssueProperty(
            issueKey,
            HANDOVER_PROPERTY_KEY,
            requestJira,
            routeBuilder,
            logger
        );

        if (isExistingHandover(latestRecord)) {
            return await recordBlocked(
                'Handover created during event processing',
                'post-claim-record-check'
            );
        }

        const latestRequest = await readIssueProperty(
            issueKey,
            CAPTURE_PROPERTY_KEY,
            requestJira,
            routeBuilder,
            logger
        );

        if (latestRequest) {
            return await recordBlocked(
                'Capture request created during event processing',
                'post-claim-request-check'
            );
        }

        const requestedAt = clock().toISOString();

        // The shared builder keeps this shape identical to the request the
        // issue panel creates for the manual "Start handover interview" path.
        const captureRequest = buildCaptureRequest({
            issueKey,
            issueId,
            actor,
            requestedAt,
            trigger: TRIGGER_STATUS_TRANSITION,
            targetStatus: HANDOVER_STATUS_NAME,
        });

        await createCaptureRequest(
            issueKey,
            captureRequest,
            requestJira,
            routeBuilder,
            logger
        );

        logger.log(
            `Pending handover capture created for ${issueKey}.`
        );

        await recordTriggerEvent(recordEvent, {
            projectKey,
            issueKey,
            operationId,
            actor,
            eventType: 'operation-succeeded',
            outcome: 'succeeded',
            details: {
                stage: 'capture-request-created',
            },
        });

        return {
            success: true,
            issueKey,
            captureStatus: 'pending',
            requestedAt,
            message:
                'A pending expert handover capture request was created.',
        };
    } catch (error) {
        const message = String(error?.message ?? '');
        const httpMatch = message.match(/\bHTTP\s+(\d{3})\b/i);
        const httpStatus = httpMatch
            ? Number(httpMatch[1])
            : undefined;

        logger.error(
            'Handover status-transition processing failed:',
            issueKey,
            message
        );

        await recordTriggerEvent(recordEvent, {
            projectKey,
            issueKey,
            operationId,
            actor,
            eventType: 'operation-failed',
            outcome: 'failed',
            details: {
                stage: 'trigger-processing',
                errorCode: 'HANDOVER_TRIGGER_FAILED',
                httpStatus,
                retryable:
                    httpStatus !== undefined && httpStatus >= 500,
                reconciliationRequired: true,
            },
        });

        // Preserve the existing failure behavior: let Forge know that
        // trigger processing failed instead of reporting a false success.
        throw error;
    } finally {
        // Release the claim whether the operation succeeds or fails.
        // The TTL remains a fallback if the function terminates unexpectedly.
        if (claimAcquired) {
            try {
                await storage.delete(claimKey);
            } catch (cleanupError) {
                logger.error(
                    'Unable to release Jira event claim:',
                    issueKey,
                    cleanupError
                );
            }
        }
    }
}
