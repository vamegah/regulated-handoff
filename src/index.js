
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  normalizeEvidenceAssessments,
  normalizeSections,
  validateDraftPromotion,
  validateIssueKey,
} from './domain/handover.js';
import {
  buildRevisionRecord,
  MAX_RECORD_SIZE_BYTES,
} from './domain/revision.js';
import {
  assertIndependentReviewer,
  buildCaptureRecord,
  buildReviewedRecord,
} from './domain/record-mutations.js';
import {
  buildSynchronizationDiff,
  getSyncOperationId,
  normalizeStorageForComparison,
} from './domain/confluence-sync.js';
import { toSiteConfluencePath } from './domain/confluence-content.js';
import {
  createHandoverDraft,
  renderHandoverPageBody,
  getHandoverConfluencePage,
  updateHandoverConfluenceDraft,
} from './services/confluence.js';
import { PROFILE_CHOICE_KEY, selectInterviewProfile } from './domain/interview-profiles.js';
import { normalizeInvocationContext } from './domain/invocation-context.js';
import { readIssueClassification } from './services/issue-classification.js';
import { randomUUID } from 'node:crypto';
import {
  recordOperationalEvent,
  listProjectOperationalEvents,
} from './services/operational-events.js';
export { handler } from './resolvers/index.js';
export { onIssueUpdated } from './triggers/issue-updated.js';



// This property key is shared with the Jira issue-panel frontend.
// Keeping it stable allows the panel and Rovo actions to use the same record.
const PROPERTY_KEY = 'regulated-handoff-context.record.v1';

// All operations that mutate the Jira handover property must use this
// shared lock. Separate locks would allow capture, review, revision,
// and Confluence linking to race with one another.
const RECORD_LOCK_TTL_MINUTES = 10;

function getRecordLockKey(issueKey) {
  return `expert-handover-record:${issueKey}`;
}

// Extract the current user's Jira context where available.
// Never use a user-supplied issue key as proof of authorization.
function getIssueKey(payload) {
  const contextualKey = payload?.context?.jira?.issueKey;
  const suppliedKey = payload?.issueKey;

  return validateIssueKey(contextualKey || suppliedKey);
}

async function readIssuePropertyAsUser(issueKey, propertyKey) {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${propertyKey}`,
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

    console.error(
      'Jira property retrieval failed:',
      propertyKey,
      response.status,
      details
    );

    throw new Error(
      `Unable to retrieve Jira property. HTTP ${response.status}.`
    );
  }

  const result = await response.json();
  return result.value ?? null;
}

// Writes a success line for `forge logs`: action, issue key, record version
// and page ID only, never expert text. Logging must never turn a completed
// save into a failure, so a logger without `log` or a throwing logger is
// ignored.
function logSuccess(logger, ...details) {
  try {
    if (typeof logger?.log === 'function') {
      logger.log(...details);
    }
  } catch {
    // Diagnostics only.
  }
}

const REVIEW_LOCK_TTL_MINUTES = 10;

// Record an independent human review without modifying the expert's
// original five sections.
export async function reviewExpertHandoverImpl(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const actor = context?.accountId;
  const storage = dependencies.storage ?? kvs;
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const requestJira = dependencies.requestJira ?? (
    (...args) => api.asUser().requestJira(...args)
  );
  const routeBuilder = dependencies.routeBuilder ?? route;
  const clock = dependencies.clock ?? (() => new Date());
  const logger = dependencies.logger ?? console;
  let issueKey = '';
  let lockKey = '';
  let lockAcquired = false;

  try {
    issueKey = getIssueKey(payload);

    if (!actor) {
      throw new Error(
        'Unable to identify the invoking Atlassian reviewer.'
      );
    }

    const expectedVersion = Number(payload?.expectedVersion);

    if (
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      throw new Error(
        'A valid expected record version is required.'
      );
    }

    const decision = String(payload?.decision ?? '')
      .trim()
      .toLowerCase();

    if (!['reviewed', 'changes-requested'].includes(decision)) {
      throw new Error(
        'The review decision must be reviewed or changes-requested.'
      );
    }

    const reviewComments = String(
      payload?.reviewComments ?? ''
    ).trim();

    if (!reviewComments) {
      throw new Error(
        'Review comments are required.'
      );
    }

    if (reviewComments.length > 4000) {
      throw new Error(
        'Review comments exceed the 4,000 character limit.'
      );
    }

    // Require the invoking user to have Administer Projects permission
    // in the project containing this Jira issue.
    const projectKey = issueKey.replace(/-\d+$/, '');

    const permissionResponse = await requestJira(
      routeBuilder`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`,
      {
        headers: {
          Accept: 'application/json',
        },
      }
    );

    if (!permissionResponse.ok) {
      throw new Error(
        `Unable to verify reviewer project permissions. HTTP ${permissionResponse.status}.`
      );
    }

    const permissionResult = await permissionResponse.json();
    const canAdministerProject =
      permissionResult?.permissions?.ADMINISTER_PROJECTS
        ?.havePermission === true;

    if (!canAdministerProject) {
      throw new Error(
        'Review denied. The invoking user must have Administer Projects permission in this Jira project.'
      );
    }

    lockKey = getRecordLockKey(issueKey);

    // Only one review operation per issue may proceed at a time.
    await storage.set(
      lockKey,
      {
        issueKey,
        actor,
        expectedVersion,
        startedAt: clock().toISOString(),
      },
      {
        keyPolicy: 'FAIL_IF_EXISTS',
        ttl: {
          value: REVIEW_LOCK_TTL_MINUTES,
          unit: 'MINUTES',
        },
      }
    );

    lockAcquired = true;

    // Read the record after acquiring the claim.
    const record = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (!record || record.recordType !== 'expert-handover') {
      throw new Error(
        'No promoted expert handover exists. Draft records cannot be reviewed.'
      );
    }

    assertIndependentReviewer(record, actor);

    const currentVersion = Number(record.version || 1);

    if (currentVersion !== expectedVersion) {
      throw new Error(
        `Version conflict. Expected version ${expectedVersion}, but the current record is version ${currentVersion}. Retrieve the latest record before reviewing.`
      );
    }

    if (record.reviewStatus === 'reviewed') {
      return {
        success: false,
        alreadyReviewed: true,
        issueKey,
        version: currentVersion,
        message:
          'This handover has already been reviewed. A separate revision workflow is required for subsequent changes.',
      };
    }

    if (record.reviewStatus === 'changes-requested') {
      return {
        success: false,
        changesAlreadyRequested: true,
        issueKey,
        version: currentVersion,
        message:
          'Changes have already been requested. The expert record remains unchanged. A separate authorized revision workflow is required before another review.',
      };
    }

    const reviewedAt = clock().toISOString();

    const evidenceAssessments = normalizeEvidenceAssessments(
      payload?.evidenceAssessments,
      actor,
      reviewedAt
    );

    const { updatedRecord, verificationStatus } = buildReviewedRecord(record, {
      actor,
      decision,
      reviewComments,
      evidenceAssessments,
      reviewedAt,
    });
    const serializedRecord = JSON.stringify(updatedRecord);

    // Re-read immediately before writing to detect an intervening update.
    const latestRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      !latestRecord ||
      latestRecord.recordType !== 'expert-handover' ||
      Number(latestRecord.version || 1) !== currentVersion
    ) {
      throw new Error(
        'The handover changed during review. No review was saved. Retrieve the latest version and try again.'
      );
    }

    const updateResponse = await requestJira(
      routeBuilder`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`,
      {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: serializedRecord,
      }
    );

    if (!updateResponse.ok) {
      throw new Error(
        `Jira rejected the review update. HTTP ${updateResponse.status}.`
      );
    }

    // Verify that the intended review was persisted.
    const savedRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );


    if (
      !savedRecord ||
      savedRecord.version !== currentVersion + 1 ||
      savedRecord.lastReview?.reviewer !== actor ||
      savedRecord.lastReview?.reviewedAt !== reviewedAt
    ) {
      throw new Error(
        'The review save could not be verified. Check the Jira issue property before retrying.'
      );
    }

    // Metadata only, so a review can be confirmed from `forge logs`.
    logSuccess(logger, 'Expert handover review saved:', issueKey, decision, savedRecord.version);

    return {
      success: true,
      issueKey,
      decision,
      reviewer: actor,
      version: savedRecord.version,
      reviewStatus: savedRecord.reviewStatus,
      verificationStatus: savedRecord.verificationStatus,
      evidenceAssessmentsCount: evidenceAssessments.length,
      message: decision === 'reviewed'
        ? 'The independent human review was recorded. This does not constitute regulatory approval.'
        : 'The reviewer requested changes. The original expert responses were preserved and were not modified.',
    };
  } catch (error) {
    logger.error('reviewExpertHandover error:', error);

    return {
      success: false,
      issueKey,
      message:
        error.message ||
        'Unable to complete the expert handover review.',
    };
  } finally {
    if (lockAcquired) {
      try {
        await storage.delete(lockKey);
      } catch (lockCleanupError) {
        logger.error(
          'Unable to release expert handover review claim:',
          issueKey,
          lockCleanupError
        );
      }
    }
  }
}


// Revise an existing expert handover after a human reviewer has
// requested changes or completed a review.
//
// The previous version is preserved as an immutable snapshot.
// The revised record always returns to pending-human-review and
// unverified. This action never updates or publishes Confluence.
export async function reviseExpertHandoverImpl(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const actor = context?.accountId;
  const storage = dependencies.storage ?? kvs;
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const requestJira = dependencies.requestJira ?? (
    (...args) => api.asUser().requestJira(...args)
  );
  const routeBuilder = dependencies.routeBuilder ?? route;
  const clock = dependencies.clock ?? (() => new Date());
  const logger = dependencies.logger ?? console;

  let issueKey = '';
  let lockKey = '';
  let lockAcquired = false;
  let retainLock = false;

  try {
    issueKey = getIssueKey(payload);

    if (!actor) {
      throw new Error(
        'Unable to identify the invoking Atlassian user.'
      );
    }

    const expectedVersion = Number(payload?.expectedVersion);

    if (
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      throw new Error(
        'A valid expected record version is required.'
      );
    }

    const revisionReason = String(
      payload?.revisionReason ?? ''
    ).trim();

    if (revisionReason.length < 10) {
      throw new Error(
        'A revision reason of at least 10 characters is required.'
      );
    }

    if (revisionReason.length > 2000) {
      throw new Error(
        'The revision reason exceeds the 2,000 character limit.'
      );
    }

    const revisionConfirmation = String(
      payload?.revisionConfirmation ?? ''
    ).trim();

    if (revisionConfirmation.length < 10) {
      throw new Error(
        'Explicit confirmation of the five resulting sections is required.'
      );
    }

    if (revisionConfirmation.length > 2000) {
      throw new Error(
        'The revision confirmation exceeds the 2,000 character limit.'
      );
    }

    // Validate all five resulting sections before acquiring the lock.
    const sections = normalizeSections(payload);

    lockKey = getRecordLockKey(issueKey);

    // One mutation at a time for this Jira issue.
    try {
      await storage.set(
        lockKey,
        {
          issueKey,
          actor,
          operation: 'revision',
          expectedVersion,
          startedAt: clock().toISOString(),
        },
        {
          keyPolicy: 'FAIL_IF_EXISTS',
          ttl: {
            value: RECORD_LOCK_TTL_MINUTES,
            unit: 'MINUTES',
          },
        }
      );

      lockAcquired = true;
    } catch (lockError) {
      logger.warn(
        'Handover record mutation is already in progress:',
        issueKey,
        lockError.message
      );

      return {
        success: false,
        inProgress: true,
        issueKey,
        message:
          'Another capture, review, revision, or publishing operation is in progress for this issue. No second mutation was started.',
      };
    }

    // Read the latest record only after acquiring the shared lock.
    const record = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      !record ||
      record.recordType !== 'expert-handover'
    ) {
      throw new Error(
        'A promoted expert handover is required. Draft records cannot use the revision workflow.'
      );
    }

    const currentVersion = Number(record.version || 1);

    // Idempotency check: if the exact revision was already persisted,
    // a retry must not create another version.
    if (
      record.revision &&
      Number(record.revision.previousVersion) === expectedVersion &&
      record.revision.revisedBy === actor &&
      record.revision.reason === revisionReason
    ) {
      return {
        success: true,
        alreadyApplied: true,
        issueKey,
        version: currentVersion,
        reviewStatus: record.reviewStatus,
        verificationStatus: record.verificationStatus,
        confluenceSyncRequired:
          Boolean(record.confluence?.pageId),
        message:
          'This revision was already applied. No duplicate version was created.',
      };
    }

    if (currentVersion !== expectedVersion) {
      throw new Error(
        `Version conflict. Expected version ${expectedVersion}, but the current record is version ${currentVersion}. Retrieve the latest record and obtain confirmation again before revising.`
      );
    }

    // Only the original expert or a project administrator may revise.
    const isOriginalExpert = record.capturedBy === actor;

    if (!isOriginalExpert) {
      const projectKey = issueKey.replace(/-\d+$/, '');

      const permissionResponse = await requestJira(
        routeBuilder`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`,
        {
          headers: {
            Accept: 'application/json',
          },
        }
      );

      if (!permissionResponse.ok) {
        throw new Error(
          `Unable to verify revision permissions. HTTP ${permissionResponse.status}.`
        );
      }

      const permissionResult = await permissionResponse.json();

      const canAdministerProject =
        permissionResult?.permissions?.ADMINISTER_PROJECTS
          ?.havePermission === true;

      if (!canAdministerProject) {
        throw new Error(
          'Revision denied. Only the original expert or a Jira project administrator may revise this handover.'
        );
      }
    }

    const revisedAt = clock().toISOString();
    const {
      updatedRecord,
      operationId,
      revisionNumber,
      changedSections,
    } = buildRevisionRecord(record, {
      issueKey,
      actor,
      sections,
      revisionReason,
      revisionConfirmation,
      revisedAt,
    });
    const serializedRecord = JSON.stringify(updatedRecord);

    // Re-read immediately before writing. This detects updates made
    // outside this application's shared mutation lock.
    const latestRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      !latestRecord ||
      latestRecord.recordType !== 'expert-handover' ||
      Number(latestRecord.version || 1) !== currentVersion
    ) {
      throw new Error(
        'The handover changed during revision. No revision was saved. Retrieve the latest version and obtain confirmation again.'
      );
    }

    const updateResponse = await requestJira(
      routeBuilder`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`,
      {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: serializedRecord,
      }
    );

    // Read back even if the PUT response is unsuccessful. A request
    // may have reached Jira even when the response is ambiguous.
    if (!updateResponse.ok) {
      const latestAfterFailure =
        await readProperty(
          issueKey,
          PROPERTY_KEY
        );

      if (
        latestAfterFailure?.revision?.operationId !==
        operationId
      ) {
        // If the read-back cannot establish the outcome, retain the
        // lock until its TTL expires to avoid an unsafe retry.
        retainLock = true;

        throw new Error(
          `Jira returned HTTP ${updateResponse.status} and the revision could not be verified. The mutation lock will expire automatically. Check the current Jira record before retrying.`
        );
      }
    }

    const savedRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      savedRecord?.revision?.operationId !== operationId ||
      Number(savedRecord.version) !== currentVersion + 1
    ) {
      retainLock = true;

      throw new Error(
        'The revision save could not be verified. The mutation lock will expire automatically. Check the Jira property before retrying.'
      );
    }

    logger.log(
      'Expert handover revision successfully saved:',
      issueKey,
      savedRecord.version
    );

    return {
      success: true,
      issueKey,
      version: savedRecord.version,
      previousVersion: currentVersion,
      revisionNumber,
      changedSections,
      revisedBy: actor,
      revisedAt,
      reviewStatus: savedRecord.reviewStatus,
      verificationStatus: savedRecord.verificationStatus,
      confluenceSyncRequired: Boolean(
        savedRecord.confluence?.pageId
      ),
      confluencePageId:
        savedRecord.confluence?.pageId ?? null,
      message:
        'The expert handover revision was saved. The previous version and its review history were preserved.The revised record is pending independent human review and its evidence verification status has been reset to unverified. Any linked Confluence page remains unchanged.',
    };
  } catch (error) {
    logger.error('reviseExpertHandover error:', error);

    return {
      success: false,
      issueKey,
      message:
        error.message ||
        'Unable to revise the expert handover.',
    };
  } finally {
    if (lockAcquired && !retainLock) {
      try {
        await storage.delete(lockKey);
      } catch (lockCleanupError) {
        logger.error(
          'Unable to release expert handover mutation lock:',
          issueKey,
          lockCleanupError
        );
      }
    }
  }
}


// Capture a confirmed expert handover.
// The Jira REST API request runs as the invoking user, so Jira permissions
// are applied by Atlassian rather than bypassed by an app-level identity.

export async function captureExpertHandoverImpl(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const LOCK_TTL_MINUTES = 10;
  const CAPTURE_PROPERTY_KEY =
    'regulated-handoff-context.capture.v1';
  const actor = context?.accountId;
  const storage = dependencies.storage ?? kvs;
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const requestJira = dependencies.requestJira ?? (
    (...args) => api.asUser().requestJira(...args)
  );
  const routeBuilder = dependencies.routeBuilder ?? route;
  const clock = dependencies.clock ?? (() => new Date());
  const logger = dependencies.logger ?? console;

  const expectedDraftCapturedAt =
    typeof payload?.expectedDraftCapturedAt === 'string'
      ? payload.expectedDraftCapturedAt.trim()
      : '';

  const confirmationSummary =
    typeof payload?.confirmationSummary === 'string'
      ? payload.confirmationSummary.trim()
      : '';
  let issueKey = '';
  let lockKey = '';
  let lockAcquired = false;
  let releaseLock = true;

  try {
    issueKey = getIssueKey(payload);
    lockKey = getRecordLockKey(issueKey);
    if (!actor) {
      throw new Error(
        'Unable to identify the invoking Atlassian user.'
      );
    }

    if (!confirmationSummary) {
      throw new Error(
        'A summary of the expert-confirmed responses is required.'
      );
    }

    if (confirmationSummary.length > 2000) {
      throw new Error(
        'The confirmation summary exceeds the 2,000 character limit.'
      );
    }

    const sections = normalizeSections(payload);

    // Check for an existing record before attempting the lock.
    let existingRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    // A completed expert record is never silently replaced.
    if (existingRecord?.recordType === 'expert-handover') {
      return {
        success: false,
        alreadyExists: true,
        issueKey,
        version: existingRecord.version ?? 1,
        message:
          'An expert handover already exists. It was not overwritten. Use the existing record or an explicitly authorized revision workflow.',
      };
    }

    // A draft must be explicitly identified by its current timestamp.
    validateDraftPromotion(existingRecord, expectedDraftCapturedAt);

    // Atomic claim: only one capture operation for this issue
    // can pass this point at a time.
    try {
      await storage.set(
        lockKey,
        {
          issueKey,
          actor,
          startedAt: clock().toISOString(),
        },
        {
          keyPolicy: 'FAIL_IF_EXISTS',
          ttl: {
            value: LOCK_TTL_MINUTES,
            unit: 'MINUTES',
          },
        }
      );

      lockAcquired = true;
    } catch (lockError) {
      // A concurrent invocation may have completed while this
      // invocation was attempting to acquire the claim.
      const latestRecord = await readProperty(
        issueKey,
        PROPERTY_KEY
      );

      if (
        latestRecord?.recordType === 'expert-handover'
      ) {
        return {
          success: true,
          alreadyCaptured: true,
          issueKey,
          version: latestRecord.version ?? 1,
          capturedAt: latestRecord.capturedAt,
          message:
            'The expert handover was already captured by another invocation. No duplicate record was created.',
        };
      }

      logger.warn(
        'Expert handover capture claim already exists:',
        issueKey,
        lockError.message
      );

      return {
        success: false,
        inProgress: true,
        issueKey,
        message:
          'Another handover capture operation is in progress for this issue. No second capture was started.',
      };
    }

    // Re-read after acquiring the claim. This closes the gap
    // between the initial check and lock acquisition.
    existingRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      existingRecord?.recordType === 'expert-handover'
    ) {
      return {
        success: true,
        alreadyCaptured: true,
        issueKey,
        version: existingRecord.version ?? 1,
        capturedAt: existingRecord.capturedAt,
        message:
          'An expert handover already exists. No replacement was made.',
      };
    }

    validateDraftPromotion(
      existingRecord,
      expectedDraftCapturedAt,
      { phase: 'after-lock' }
    );

    const now = clock().toISOString();

    const {
      record,
      operationId,
      promotedFromDraft,
    } = buildCaptureRecord(existingRecord, {
      issueKey,
      actor,
      sections,
      confirmationSummary,
      capturedAt: now,
    });
    const serializedRecord = JSON.stringify(record);

    // Persist the expert record.
    const response = await requestJira(
      routeBuilder`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`,
      {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: serializedRecord,
      }
    );

    if (!response.ok) {
      // The request may have reached Jira even if the response
      // was unsuccessful. Verify before deciding whether to retry.
      releaseLock = false;

      const latestRecord = await readProperty(
        issueKey,
        PROPERTY_KEY
      );

      if (
        latestRecord?.promotion?.operationId === operationId
      ) {
        releaseLock = true;
      } else {
        throw new Error(
          `Jira rejected the expert handover save. HTTP ${response.status}.`
        );
      }
    }

    // Verify that Jira contains the expected operation.
    const savedRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      savedRecord?.promotion?.operationId !== operationId
    ) {
      releaseLock = false;

      throw new Error(
        'The save could not be verified. The capture claim was retained to prevent an unsafe duplicate operation. Check the Jira property before retrying.'
      );
    }

    releaseLock = true;

    // Mark the automated capture request as completed.
    // This is a secondary update; the expert record remains
    // the authoritative result if this update fails.
    let captureRequestUpdated = false;

    try {
      const captureRequest = await readProperty(
        issueKey,
        CAPTURE_PROPERTY_KEY
      );

      if (captureRequest?.status === 'pending') {
        const updatedRequest = {
          ...captureRequest,
          status: 'captured',
          capturedAt: now,
          capturedBy: actor,
          recordVersion: record.version,
          audit: [
            ...(Array.isArray(captureRequest.audit)
              ? captureRequest.audit
              : []),
            {
              event: 'CAPTURE_REQUEST_COMPLETED',
              actor,
              timestamp: now,
              recordVersion: record.version,
            },
          ].slice(-50),
        };

        const updateResponse = await requestJira(
          routeBuilder`/rest/api/3/issue/${issueKey}/properties/${CAPTURE_PROPERTY_KEY}`,
          {
            method: 'PUT',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(updatedRequest),
          }
        );

        captureRequestUpdated = updateResponse.ok;
      }
    } catch (captureUpdateError) {
      logger.error(
        'Capture request status update failed:',
        issueKey,
        captureUpdateError
      );
    }

    logger.log(
      'Expert handover successfully captured:',
      issueKey,
      record.version
    );

    return {
      success: true,
      issueKey,
      status: record.status,
      verificationStatus: record.verificationStatus,
      version: record.version,
      promotedFromDraft,
      capturedAt: now,
      captureRequestUpdated,
      message: promotedFromDraft
        ? 'The confirmed expert responses were successfully promoted. The original draft was preserved in the record.'
        : 'The expert handover was successfully captured.',
    };
  } catch (error) {
    logger.error('captureExpertHandover error:', error);

    return {
      success: false,
      issueKey,
      message:
        error.message ||
        'Unable to capture the expert handover.',
    };
  } finally {
    if (lockAcquired && releaseLock) {
      try {
        await storage.delete(lockKey);
      } catch (lockCleanupError) {
        logger.error(
          'Unable to release expert handover capture claim:',
          issueKey,
          lockCleanupError
        );
      }
    }
  }
}

const HANDOVER_PROPERTY_KEY = 'regulated-handoff-context.record.v1';

// Creates a Confluence draft from an existing Jira handover.
// This action reads the Jira record as the invoking user and creates the
// Confluence page using that same user's permissions.

export async function publishHandoverToConfluenceImpl(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const storage = dependencies.storage ?? kvs;
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const requestJira = dependencies.requestJira ?? (
    (...args) => api.asUser().requestJira(...args)
  );
  const routeBuilder = dependencies.routeBuilder ?? route;
  const createDraft = dependencies.createDraft ?? createHandoverDraft;
  const clock = dependencies.clock ?? (() => new Date());
  const logger = dependencies.logger ?? console;
  let issueKey = '';
  let lockKey = '';
  let lockAcquired = false;

  try {
    issueKey = getIssueKey(payload);
    const spaceId = String(payload?.spaceId ?? '').trim();

    if (!context?.accountId) {
      throw new Error(
        'Unable to identify the invoking Atlassian user.'
      );
    }

    if (!spaceId) {
      throw new Error(
        'A Confluence destination space is required.'
      );
    }

    lockKey = getRecordLockKey(issueKey);

    try {
      await storage.set(
        lockKey,
        {
          issueKey,
          actor: context.accountId,
          operation: 'confluence-link',
          startedAt: clock().toISOString(),
        },
        {
          keyPolicy: 'FAIL_IF_EXISTS',
          ttl: {
            value: RECORD_LOCK_TTL_MINUTES,
            unit: 'MINUTES',
          },
        }
      );

      lockAcquired = true;
    } catch (lockError) {
      return {
        success: false,
        inProgress: true,
        issueKey,
        message:
          'Another handover mutation is in progress. Confluence publishing was not started.',
      };
    }

    const record = await readProperty(
      issueKey,
      HANDOVER_PROPERTY_KEY
    );

    if (
      !record ||
      !['expert-handover', 'expert-handover-draft'].includes(
        record.recordType
      )
    ) {
      throw new Error(
        'The Jira issue does not contain a valid handover record.'
      );
    }

    if (record.status !== 'draft') {
      throw new Error(
        'Only a handover draft can be published by this action.'
      );
    }

    if (record.confluence?.pageId) {
      return {
        success: true,
        alreadyPublished: true,
        issueKey,
        confluencePageId: record.confluence.pageId,
        confluenceUrl: toSiteConfluencePath(record.confluence.webUrl),
        confluenceSyncStatus:
          record.confluence.syncStatus ?? 'linked',
        message:
          'A Confluence page is already linked to this handover. This action does not update an existing page.',
      };
    }

    const originalVersion = Number(record.version || 1);

    const page = await createDraft({
      record,
      spaceId,
      regulationTags: payload?.regulationTags,
    });

    const latestRecord = await readProperty(
      issueKey,
      HANDOVER_PROPERTY_KEY
    );

    if (
      !latestRecord ||
      Number(latestRecord.version || 1) !== originalVersion ||
      latestRecord.confluence?.pageId
    ) {
      logger.error(
        'Confluence draft created, but Jira record changed before linking:',
        issueKey,
        page.pageId
      );

      return {
        success: false,
        partialSuccess: true,
        issueKey,
        confluencePageId: page.pageId,
        confluenceUrl: page.webUrl,
        message:
          'The Confluence draft was created, but the Jira record changed before the page could be linked. Do not retry blindly. Reconcile the existing Confluence page with the current Jira record.',
      };
    }

    const linkedAt = clock().toISOString();

    const updatedRecord = {
      ...latestRecord,
      confluence: {
        pageId: page.pageId,
        title: page.title,
        spaceId: page.spaceId,
        webUrl: page.webUrl,
        status: page.status,
        linkedAt,
        linkedBy: context.accountId,
        regulationTags: page.regulationTags,
        syncStatus: 'linked',
      },
      audit: [
        ...(Array.isArray(latestRecord.audit)
          ? latestRecord.audit
          : []),
        {
          event: 'CONFLUENCE_DRAFT_CREATED',
          actor: context.accountId,
          timestamp: linkedAt,
          confluencePageId: page.pageId,
        },
      ].slice(-50),
    };

    const updateResponse = await requestJira(
      routeBuilder`/rest/api/3/issue/${issueKey}/properties/${HANDOVER_PROPERTY_KEY}`,
      {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(updatedRecord),
      }
    );

    if (!updateResponse.ok) {
      logger.error(
        'Confluence page created, but Jira linking failed:',
        page.pageId,
        updateResponse.status
      );

      return {
        success: false,
        partialSuccess: true,
        issueKey,
        confluencePageId: page.pageId,
        confluenceUrl: page.webUrl,
        message:
          'The Confluence draft was created, but linking it to Jira failed. Do not retry blindly; reconcile this page before another attempt.',
      };
    }

    const savedRecord = await readProperty(
      issueKey,
      HANDOVER_PROPERTY_KEY
    );

    if (
      savedRecord?.confluence?.pageId !== page.pageId
    ) {
      return {
        success: false,
        partialSuccess: true,
        issueKey,
        confluencePageId: page.pageId,
        confluenceUrl: page.webUrl,
        message:
          'The Confluence draft was created, but the Jira link could not be verified. Reconcile the page before retrying.',
      };
    }

    logSuccess(logger, 'Confluence draft created and linked:', issueKey, page.pageId);

    return {
      success: true,
      issueKey,
      confluencePageId: page.pageId,
      confluenceUrl: page.webUrl,
      confluenceStatus: page.status,
      verificationStatus:
        savedRecord.verificationStatus || 'unverified',
      message:
        'Confluence draft created and linked. The page remains a draft pending human review.',
    };
  } catch (error) {
    logger.error(
      'publishHandoverToConfluence error:',
      error
    );

    return {
      success: false,
      issueKey,
      message:
        error.message ||
        'Unable to publish the handover draft.',
    };
  } finally {
    if (lockAcquired) {
      try {
        await storage.delete(lockKey);
      } catch (lockCleanupError) {
        logger.error(
          'Unable to release handover mutation lock:',
          issueKey,
          lockCleanupError
        );
      }
    }
  }
}



export async function queryExpertContext(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const logger = dependencies.logger ?? console;

  try {
    const issueKey = getIssueKey(payload);

    if (!context?.accountId) {
      throw new Error('Unable to identify the invoking Atlassian user.');
    }

    const handoverRecord = await readProperty(issueKey, PROPERTY_KEY);
    const pendingCapture = await readProperty(
      issueKey,
      'regulated-handoff-context.capture.v1'
    );

    const hasHandover = Boolean(
      handoverRecord &&
      ['expert-handover', 'expert-handover-draft'].includes(
        handoverRecord.recordType
      )
    );

    // Tailor the interview questions only when no record exists yet.
    let interviewProfile = null;

    if (!hasHandover) {
      let classification = {};

      try {
        const readClassification = dependencies.readIssueClassification ?? (
          (key) => readIssueClassification(key, {
            requestJira: (...args) => api.asUser().requestJira(...args),
            routeBuilder: route,
          })
        );
        classification = await readClassification(issueKey);
      } catch (classificationError) {
        // Jira also answers 404 for a missing issue property, so the record
        // reads above cannot tell a missing issue from an issue with no
        // handover. The issue read can: 404 means the issue does not exist
        // or the user cannot see it. Stop here instead of starting an
        // interview that could never be saved.
        if (classificationError?.status === 404) {
          logger.warn('Issue not found or not visible to the user:', issueKey);

          // The query itself succeeded; its answer is "no such issue". Return
          // the same shape as a successful query: the external MCP endpoint
          // dropped the connection on the earlier `success: false` result
          // (seen live 2026-12-08 on CLSD-9999), while Rovo handled both.
          return {
            success: true,
            issueNotFound: true,
            issueKey,
            hasHandover: false,
            handover: null,
            interviewProfile: null,
            pendingCapture: null,
            captureRequired: false,
            message:
              `Jira issue ${issueKey} was not found, or you do not have permission to view it. Check the issue key before starting a handover interview.`,
          };
        }

        // Any other failure (for example a Jira outage) falls back to the
        // default questions so the interview can still proceed.
        logger.warn(
          'Interview profile fell back to defaults:',
          issueKey,
          classificationError?.message
        );
      }

      // A manual choice on the issue replaces the label matching. The choice
      // only tailors question wording, so an unreadable property falls back
      // to the automatic profile instead of failing the whole query.
      let profileChoice = null;

      try {
        profileChoice = await readProperty(issueKey, PROFILE_CHOICE_KEY);
      } catch (choiceError) {
        logger.warn(
          'Interview profile choice unreadable, using the automatic profile:',
          issueKey,
          choiceError?.message
        );
      }

      interviewProfile = selectInterviewProfile({ ...classification, choice: profileChoice });

      // Metadata only, so a wrong profile can be diagnosed from `forge logs`.
      // Label text and expert answers are never logged.
      logger.log(
        'Interview profile selected:',
        issueKey,
        interviewProfile.profileId,
        interviewProfile.source
      );
    } else {
      logger.log(
        'Interview profile skipped because a handover record exists:',
        issueKey
      );
    }

    return {
      success: true,
      issueKey,
      hasHandover,
      handover: hasHandover ? handoverRecord : null,
      interviewProfile,
      pendingCapture,
      captureRequired: Boolean(
        pendingCapture?.status === 'pending' && !hasHandover
      ),
      message: hasHandover
        ? 'An existing expert handover record was found.'
        : pendingCapture?.status === 'pending'
          ? 'A pending expert handover interview is required.'
          : 'No expert handover record or pending capture request was found.',
    };
  } catch (error) {
    logger.error('queryExpertContext error:', error);

    return {
      success: false,
      message: error.message || 'Unable to retrieve expert context.',
    };
  }
}


// ============================================================
// CONTROLLED CONFLUENCE SYNCHRONIZATION
// ============================================================

async function checkProjectAdminPermission(issueKey, {
  requestJira = (...args) => api.asUser().requestJira(...args),
  routeBuilder = route,
} = {}) {
  const projectKey = issueKey.replace(/-\d+$/, '');

  const response = await requestJira(
    routeBuilder`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`,
    {
      headers: {
        Accept: 'application/json',
      },
    }
  );

  if (!response.ok) {
    throw new Error(
      `Unable to verify project administrator permission. HTTP ${response.status}.`
    );
  }

  const result = await response.json();

  return (
    result?.permissions?.ADMINISTER_PROJECTS?.havePermission === true
  );
}

// PREVIEW
// Reads Jira and the linked Confluence page.
// This operation never writes to either system.
export async function previewHandoverSync(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const requestConfluence = dependencies.requestConfluence ?? (
    (...args) => api.asUser().requestConfluence(...args)
  );
  const routeBuilder = dependencies.routeBuilder ?? route;
  const logger = dependencies.logger ?? console;
  const getPage = dependencies.getPage ?? (
    (pageId) => getHandoverConfluencePage(pageId, {
      requestConfluence,
      routeBuilder,
      logger,
    })
  );
  let issueKey = '';

  try {
    issueKey = getIssueKey(payload);

    if (!context?.accountId) {
      throw new Error('Unable to identify the invoking Atlassian user.');
    }

    const record = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      !record ||
      record.recordType !== 'expert-handover'
    ) {
      throw new Error(
        'A promoted expert handover is required before synchronization.'
      );
    }

    if (!record.confluence?.pageId) {
      throw new Error(
        'No Confluence page is linked to this Jira handover.'
      );
    }

    const page = await getPage(record.confluence.pageId);

    if (String(page.id) !== String(record.confluence.pageId)) {
      throw new Error(
        'The retrieved Confluence page does not match the linked page ID.'
      );
    }

    if (page.status !== 'draft') {
      return {
        success: false,
        issueKey,
        pageId: page.id,
        pageStatus: page.status,
        message:
          'The linked Confluence page is not a draft. Synchronization is blocked to protect published content.',
      };
    }

    const diff = buildSynchronizationDiff(record, page);

    const recordVersion = Number(record.version || 1);
    const pageVersion = Number(page.version?.number);

    if (!Number.isInteger(pageVersion) || pageVersion < 1) {
      throw new Error(
        'The Confluence page version could not be established.'
      );
    }

    const metadataPending =
      record.confluence.lastSynchronizedRecordVersion !== recordVersion ||
      record.confluence.syncStatus !== 'synced';

    const alreadySynchronized =
      !metadataPending && !diff.bodyChanged;

    return {
      success: true,
      issueKey,
      recordVersion,
      pageId: page.id,
      pageTitle: page.title,
      pageUrl:
        toSiteConfluencePath(record.confluence.webUrl) ??
        toSiteConfluencePath(page._links?.webui),
      pageStatus: page.status,
      confluenceVersion: pageVersion,
      syncStatus: record.confluence.syncStatus ?? 'linked',
      changedSections: diff.changedSections,
      changes: diff.changes,
      bodyChanged: diff.bodyChanged,
      alreadySynchronized,
      metadataPending,
      synchronizationRequired:
        !alreadySynchronized,
      message: alreadySynchronized
        ? 'The linked Confluence draft already matches the current Jira record.'
        : diff.bodyChanged
          ? 'A synchronization preview is ready. Review the differences and explicitly confirm before updating the existing Confluence draft.'
          : 'No content differences were detected.',
    };
  } catch (error) {
    logger.error('previewHandoverSync error:', error);

    return {
      success: false,
      issueKey,
      message:
        error.message ||
        'Unable to preview Confluence synchronization.',
    };
  }
}


// READ-ONLY RECOVERY PREVIEW
// Correlates the current Jira/Confluence state with the operational journal.
// It never repairs or mutates either product. The existing synchronization
// action remains the only recovery path and still requires explicit human
// confirmation, exact versions, authorization, and the shared mutation lock.
export async function previewHandoverRecovery(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const listEvents = dependencies.listEvents ?? listProjectOperationalEvents;
  const logger = dependencies.logger ?? console;
  const previewSync = dependencies.previewSync ?? (
    (syncPayload, syncContext) => previewHandoverSync(
      syncPayload,
      syncContext,
      {
        readProperty,
        requestConfluence: dependencies.requestConfluence,
        routeBuilder: dependencies.routeBuilder,
        getPage: dependencies.getPage,
        logger,
      }
    )
  );
  let issueKey = '';

  try {
    issueKey = getIssueKey(payload);

    if (!context?.accountId) {
      throw new Error('Unable to identify the invoking Atlassian user.');
    }

    const record = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (!record || record.recordType !== 'expert-handover') {
      throw new Error(
        'A promoted expert handover is required before recovery can be assessed.'
      );
    }

    if (!record.confluence?.pageId) {
      throw new Error(
        'No linked Confluence page exists. Recovery cannot create a replacement page.'
      );
    }

    const projectKey = issueKey.replace(/-\d+$/, '');
    const journal = await listEvents(projectKey, {
      limit: 100,
    });

    const issueEvents = journal.events
      .filter((event) => event.issueKey === issueKey)
      .filter((event) =>
        event.operation === 'confluence-sync' &&
        (
          event.details?.reconciliationRequired === true ||
          [
            'operation-failed',
            'operation-partial',
            'operation-conflict',
          ].includes(event.eventType)
        )
      )
      .slice(0, 20)
      .map((event) => ({
        eventId: event.eventId,
        operationId: event.operationId,
        eventType: event.eventType,
        outcome: event.outcome,
        actor: event.actor,
        timestamp: event.timestamp,
        details: event.details,
      }));

    const synchronizationPreview = await previewSync(
      { issueKey },
      context
    );

    if (!synchronizationPreview.success) {
      return {
        success: false,
        issueKey,
        events: issueEvents,
        message:
          synchronizationPreview.message ||
          'Unable to inspect the linked Confluence draft. No recovery was attempted.',
      };
    }

    const metadataPending =
      synchronizationPreview.metadataPending === true;
    const bodyChanged =
      synchronizationPreview.bodyChanged === true;
    const journalRequiresAttention = issueEvents.some((event) =>
      event.details?.reconciliationRequired === true
    );
    const recoveryRequired =
      metadataPending || bodyChanged || journalRequiresAttention;

    return {
      success: true,
      issueKey,
      recoveryRequired,
      recordVersion: synchronizationPreview.recordVersion,
      confluencePageId: synchronizationPreview.pageId,
      confluenceVersion: synchronizationPreview.confluenceVersion,
      pageStatus: synchronizationPreview.pageStatus,
      syncStatus: synchronizationPreview.syncStatus,
      metadataPending,
      bodyChanged,
      changedSections: synchronizationPreview.changedSections,
      events: issueEvents,
      eventFeedConsistency: journal.consistency,
      eventFeedHasMore: journal.hasMore,
      nextStep: recoveryRequired
        ? 'Review the current preview and operational events. If the proposed update is correct, obtain explicit human confirmation and invoke synchronize-handover-to-confluence with these exact versions. The synchronization action enforces authorization and locking.'
        : 'No Confluence reconciliation is currently indicated. No action is required.',
      message: recoveryRequired
        ? 'A read-only recovery preview is ready. No Jira or Confluence data was changed.'
        : 'The linked Confluence draft and Jira synchronization metadata appear reconciled. No data was changed.',
    };
  } catch (error) {
    logger.error('previewHandoverRecovery error:', error);
    return {
      success: false,
      issueKey,
      message:
        error.message ||
        'Unable to prepare the handover recovery preview.',
    };
  }
}


async function recordConfluenceSyncStageDefault({
  issueKey,
  operationId,
  actor,
  eventType,
  outcome,
  stage,
  errorCode = null,
  httpStatus = undefined,
  retryable = false,
  reconciliationRequired = false,
  conflictType = null,
}) {
  const match = String(issueKey || '').match(
    /^([A-Z][A-Z0-9_]*)-\d+$/
  );

  if (!match || !operationId) {
    return;
  }

  await recordOperationalEvent({
    projectKey: match[1],
    issueKey,
    operation: 'confluence-sync',
    operationId,
    actor: actor || null,
    eventType,
    outcome,
    details: {
      stage,
      errorCode,
      httpStatus,
      retryable,
      reconciliationRequired,
      conflictType,
    },
  });
}



// SYNCHRONIZE
// Requires a human confirmation, exact Jira record version,
// exact Confluence page version, and the shared mutation lock.
export async function synchronizeHandoverToConfluenceImpl(payload, context, dependencies = {}) {
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const storage = dependencies.storage ?? kvs;
  const readProperty = dependencies.readProperty ?? readIssuePropertyAsUser;
  const requestJira = dependencies.requestJira ?? (
    (...args) => api.asUser().requestJira(...args)
  );
  const requestConfluence = dependencies.requestConfluence ?? (
    (...args) => api.asUser().requestConfluence(...args)
  );
  const routeBuilder = dependencies.routeBuilder ?? route;
  const clock = dependencies.clock ?? (() => new Date());
  const logger = dependencies.logger ?? console;
  const recordConfluenceSyncStage =
    dependencies.recordStage ?? recordConfluenceSyncStageDefault;
  const getPage = dependencies.getPage ?? (
    (pageId) => getHandoverConfluencePage(pageId, {
      requestConfluence,
      routeBuilder,
      logger,
    })
  );
  const updatePage = dependencies.updatePage ?? (
    (input) => updateHandoverConfluenceDraft(input, {
      requestConfluence,
      routeBuilder,
      logger,
    })
  );
  const checkAdmin = dependencies.checkProjectAdminPermission ?? (
    (issueKey) => checkProjectAdminPermission(issueKey, {
      requestJira,
      routeBuilder,
    })
  );
  let issueKey = '';
  let lockKey = '';
  let lockAcquired = false;
  let retainLock = false;
  let operationId = null;
  let actor = null;
  let confluenceUpdateAttempted = false;
  let confluenceUpdateVerified = false;

  try {
    issueKey = getIssueKey(payload);
    actor = context?.accountId;

    if (!actor) {
      throw new Error('Unable to identify the invoking Atlassian user.');
    }

    const expectedRecordVersion = Number(
      payload?.expectedRecordVersion
    );

    const expectedConfluenceVersion = Number(
      payload?.expectedConfluenceVersion
    );

    if (
      !Number.isInteger(expectedRecordVersion) ||
      expectedRecordVersion < 1
    ) {
      throw new Error('A valid expected Jira record version is required.');
    }

    if (
      !Number.isInteger(expectedConfluenceVersion) ||
      expectedConfluenceVersion < 1
    ) {
      throw new Error('A valid expected Confluence page version is required.');
    }

    const confirmation = String(
      payload?.confirmation ?? ''
    ).trim();

    if (confirmation.length < 20) {
      throw new Error(
        'Explicit human confirmation of the proposed Confluence update is required.'
      );
    }

    // Use the expected Jira version to establish a deterministic
    // operation ID shared by all synchronization stage events.
    operationId = getSyncOperationId(
      issueKey,
      expectedRecordVersion,
      actor
    );

    lockKey = getRecordLockKey(issueKey);

    try {
      await storage.set(
        lockKey,
        {
          issueKey,
          actor,
          operation: 'confluence-sync',
          expectedRecordVersion,
          expectedConfluenceVersion,
          startedAt: clock().toISOString(),
        },
        {
          keyPolicy: 'FAIL_IF_EXISTS',
          ttl: {
            value: RECORD_LOCK_TTL_MINUTES,
            unit: 'MINUTES',
          },
        }
      );

      lockAcquired = true;

      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-succeeded',
        outcome: 'succeeded',
        stage: 'mutation-lock-acquired',
      });
    } catch (lockError) {
      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-blocked',
        outcome: 'blocked',
        stage: 'mutation-lock-rejected',
        errorCode: 'MUTATION_IN_PROGRESS',
        conflictType: 'MUTATION_LOCK',
      });

      return {
        success: false,
        inProgress: true,
        issueKey,
        message:
          'Another handover mutation is in progress. Synchronization was not started.',
      };
    }

    const record = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    await recordConfluenceSyncStage({
      issueKey,
      operationId,
      actor,
      eventType: 'operation-succeeded',
      outcome: 'succeeded',
      stage: 'jira-record-loaded',
    });

    if (
      !record ||
      record.recordType !== 'expert-handover'
    ) {
      throw new Error(
        'A promoted expert handover is required before synchronization.'
      );
    }

    const currentRecordVersion = Number(record.version || 1);

    if (currentRecordVersion !== expectedRecordVersion) {
      throw new Error(
        `Jira version conflict. Expected ${expectedRecordVersion}, but the current record is ${currentRecordVersion}. Run a new preview and obtain confirmation again.`
      );
    }

    if (!record.confluence?.pageId) {
      throw new Error(
        'No linked Confluence page exists. Synchronization cannot create a replacement page.'
      );
    }

    // Only the original expert or a Jira project administrator
    // may authorize synchronization of the linked draft.
    const isOriginalExpert = record.capturedBy === actor;

    if (
      !isOriginalExpert &&
      !(await checkAdmin(issueKey))
    ) {
      throw new Error(
        'Synchronization denied. Only the original expert or a Jira project administrator may update the linked Confluence draft.'
      );
    }

    await recordConfluenceSyncStage({
      issueKey,
      operationId,
      actor,
      eventType: 'operation-succeeded',
      outcome: 'succeeded',
      stage: 'synchronization-authorization-verified',
    });

    const page = await getPage(
      record.confluence.pageId
    );

    if (String(page.id) !== String(record.confluence.pageId)) {
      throw new Error(
        'The retrieved page does not match the linked Confluence page.'
      );
    }

    await recordConfluenceSyncStage({
      issueKey,
      operationId,
      actor,
      eventType: 'operation-succeeded',
      outcome: 'succeeded',
      stage: 'confluence-page-loaded',
    });

    if (page.status !== 'draft') {
      throw new Error(
        'Synchronization blocked. The linked Confluence page is no longer a draft. Published content will not be modified.'
      );
    }

    const diff = buildSynchronizationDiff(record, page);

    const versionMessage =
      `Controlled expert handover sync ${operationId}`;

    // Recognize a previous attempt that updated Confluence
    // but did not finish writing Jira synchronization metadata.
    const previousAttemptAlreadyUpdatedPage =
      page.version?.message === versionMessage &&
      !diff.bodyChanged;

    if (
      !previousAttemptAlreadyUpdatedPage &&
      Number(page.version?.number) !== expectedConfluenceVersion
    ) {
      throw new Error(
        `Confluence version conflict. The preview expected version ${expectedConfluenceVersion}, but the page is now version ${page.version?.number}. Run a new preview before synchronizing.`
      );
    }

    await recordConfluenceSyncStage({
      issueKey,
      operationId,
      actor,
      eventType: 'operation-succeeded',
      outcome: 'succeeded',
      stage: 'confluence-version-validated',
    });

    if (
      record.confluence.lastSyncOperationId === operationId &&
      record.confluence.lastSynchronizedRecordVersion ===
      currentRecordVersion &&
      !diff.bodyChanged
    ) {
      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-retried',
        outcome: 'retried',
        stage: 'already-synchronized',
      });

      logSuccess(logger, 'Confluence draft already synchronized:', issueKey, currentRecordVersion, page.id);

      return {
        success: true,
        alreadySynchronized: true,
        issueKey,
        recordVersion: currentRecordVersion,
        confluencePageId: page.id,
        confluenceVersion: page.version?.number,
        message:
          'This record version has already been synchronized. No duplicate update was made.',
      };
    }

    // Do not create a new Confluence version if the content already
    // matches. Reconcile missing Jira metadata instead.
    if (
      diff.bodyChanged &&
      !previousAttemptAlreadyUpdatedPage
    ) {
      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-started',
        outcome: 'started',
        stage: 'confluence-draft-update-started',
      });

      // Set this before the request because the remote update could
      // succeed even if the client receives an error or times out.
      confluenceUpdateAttempted = true;

      const updatedPage = await updatePage({
        page,
        expectedVersion: expectedConfluenceVersion,
        body: diff.desiredBody,
        versionMessage,
      });

      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-succeeded',
        outcome: 'succeeded',
        stage: 'confluence-draft-update-returned',
      });

      if (
        String(updatedPage.id) !== String(record.confluence.pageId) ||
        updatedPage.status !== 'draft'
      ) {
        retainLock = true;

        throw new Error(
          'The Confluence update response could not confirm the expected page ID and draft status. The mutation lock will expire automatically. Inspect the page before retrying.'
        );
      }
    }

    // Verify the page after the update, or verify that its existing
    // content already matches when no page update was necessary.
    const verifiedPage = await getPage(
      record.confluence.pageId
    );

    // Confirm by what the page says, not its exact HTML or version message:
    // Confluence reformats the stored HTML and a draft keeps one version.
    if (
      verifiedPage.status !== 'draft' ||
      normalizeStorageForComparison(verifiedPage.body?.storage?.value) !==
        normalizeStorageForComparison(diff.desiredBody)
    ) {
      retainLock = true;

      throw new Error(
        'The Confluence update could not be verified. The mutation lock will expire automatically. Inspect the existing page before retrying.'
      );
    }

    confluenceUpdateVerified = true;

    await recordConfluenceSyncStage({
      issueKey,
      operationId,
      actor,
      eventType: 'operation-succeeded',
      outcome: 'succeeded',
      stage: 'confluence-draft-verified',
    });

    // Re-read Jira before recording synchronization metadata.
    const latestRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      !latestRecord ||
      Number(latestRecord.version || 1) !== currentRecordVersion ||
      latestRecord.confluence?.pageId !== record.confluence.pageId
    ) {
      retainLock = true;

      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-partial',
        outcome: 'partial',
        stage: 'jira-record-version-recheck',
        errorCode: 'JIRA_RECORD_CHANGED',
        reconciliationRequired: true,
      });

      return {
        success: false,
        partialSuccess: true,
        issueKey,
        confluencePageId: verifiedPage.id,
        confluenceVersion: verifiedPage.version.number,
        message:
          'The Confluence draft was updated and verified, but the Jira record changed before synchronization metadata could be saved. Do not update Confluence again blindly. Reconcile the Jira record and page first.',
      };
    }

    const synchronizedAt = clock().toISOString();

    const updatedRecord = {
      ...latestRecord,
      confluence: {
        ...latestRecord.confluence,
        syncStatus: 'synced',
        lastSynchronizedRecordVersion: currentRecordVersion,
        lastSynchronizedConfluenceVersion:
          verifiedPage.version.number,
        lastSynchronizedAt: synchronizedAt,
        lastSynchronizedBy: actor,
        lastSyncOperationId: operationId,
        revisionPendingVersion: null,
      },
      audit: [
        ...(Array.isArray(latestRecord.audit)
          ? latestRecord.audit
          : []),
        {
          event: 'CONFLUENCE_DRAFT_SYNCHRONIZED',
          actor,
          timestamp: synchronizedAt,
          operationId,
          recordVersion: currentRecordVersion,
          previousConfluenceVersion: expectedConfluenceVersion,
          newConfluenceVersion: verifiedPage.version.number,
          changedSections: diff.changedSections,
          pageStatus: verifiedPage.status,
        },
      ].slice(-50),
    };

    const serializedRecord = JSON.stringify(updatedRecord);

    if (
      new TextEncoder().encode(serializedRecord).length >
      MAX_RECORD_SIZE_BYTES
    ) {
      retainLock = true;

      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-partial',
        outcome: 'partial',
        stage: 'jira-metadata-size-validation',
        errorCode: 'JIRA_RECORD_SIZE_LIMIT',
        reconciliationRequired: true,
      });

      return {
        success: false,
        partialSuccess: true,
        issueKey,
        confluencePageId: verifiedPage.id,
        confluenceVersion: verifiedPage.version.number,
        message:
          'The Confluence draft was updated, but synchronization metadata exceeds the Jira record size limit. The mutation lock will expire automatically. Reconcile the Jira metadata before retrying.',
      };
    }

    const jiraUpdateResponse = await requestJira(
      routeBuilder`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`,
      {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: serializedRecord,
      }
    );

    if (!jiraUpdateResponse.ok) {
      retainLock = true;

      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-partial',
        outcome: 'partial',
        stage: 'jira-metadata-update',
        errorCode: 'JIRA_METADATA_UPDATE_FAILED',
        httpStatus: jiraUpdateResponse.status,
        retryable: jiraUpdateResponse.status >= 500,
        reconciliationRequired: true,
      });

      return {
        success: false,
        partialSuccess: true,
        issueKey,
        confluencePageId: verifiedPage.id,
        confluenceVersion: verifiedPage.version.number,
        operationId,
        message:
          `The Confluence draft was updated and verified, but Jira rejected the synchronization metadata update (HTTP ${jiraUpdateResponse.status}). Do not repeat the page update. Retry the synchronization action after the lock expires; the operation ID allows the existing Confluence update to be recognized.`,
      };
    }

    const savedRecord = await readProperty(
      issueKey,
      PROPERTY_KEY
    );

    if (
      savedRecord?.confluence?.lastSyncOperationId !== operationId ||
      savedRecord?.confluence?.syncStatus !== 'synced'
    ) {
      retainLock = true;

      await recordConfluenceSyncStage({
        issueKey,
        operationId,
        actor,
        eventType: 'operation-partial',
        outcome: 'partial',
        stage: 'jira-metadata-verification',
        errorCode: 'JIRA_METADATA_VERIFICATION_FAILED',
        reconciliationRequired: true,
      });

      return {
        success: false,
        partialSuccess: true,
        issueKey,
        confluencePageId: verifiedPage.id,
        confluenceVersion: verifiedPage.version.number,
        operationId,
        message:
          'The Confluence draft was updated, but Jira synchronization metadata could not be verified. The mutation lock will expire automatically. Inspect the Jira record before retrying.',
      };
    }

    await recordConfluenceSyncStage({
      issueKey,
      operationId,
      actor,
      eventType: 'operation-succeeded',
      outcome: 'succeeded',
      stage: 'jira-metadata-verified',
    });

    logSuccess(logger, 'Confluence draft synchronized:', issueKey, currentRecordVersion, verifiedPage.id);

    return {
      success: true,
      issueKey,
      recordVersion: currentRecordVersion,
      confluencePageId: verifiedPage.id,
      confluenceUrl:
        toSiteConfluencePath(savedRecord.confluence.webUrl) ??
        toSiteConfluencePath(verifiedPage._links?.webui),
      confluenceVersion: verifiedPage.version.number,
      pageStatus: verifiedPage.status,
      changedSections: diff.changedSections,
      synchronizedAt,
      synchronizedBy: actor,
      operationId,
      message:
        'The existing Confluence draft was synchronized successfully. Its draft status was preserved. No page was published or approved.',
    };
  } catch (error) {
    logger.error(
      'synchronizeHandoverToConfluence error:',
      error
    );

    const failureMessage = String(error?.message ?? '');
    const httpMatch = failureMessage.match(/\bHTTP\s+(\d{3})\b/i);
    const httpStatus = httpMatch
      ? Number(httpMatch[1])
      : undefined;

    const isVersionConflict =
      /version conflict|stale version|changed during/i.test(
        failureMessage
      );

    await recordConfluenceSyncStage({
      issueKey,
      operationId,
      actor,
      eventType: isVersionConflict
        ? 'operation-conflict'
        : 'operation-failed',
      outcome: isVersionConflict
        ? 'conflict'
        : 'failed',
      stage: 'synchronization-exception',
      errorCode: isVersionConflict
        ? 'VERSION_CONFLICT'
        : 'CONFLUENCE_SYNC_EXCEPTION',
      httpStatus,
      retryable: httpStatus !== undefined && httpStatus >= 500,
      reconciliationRequired:
        confluenceUpdateVerified || confluenceUpdateAttempted,
      conflictType: isVersionConflict
        ? 'VERSION_CONFLICT'
        : null,
    });

    return {
      success: false,
      issueKey,
      message:
        error.message ||
        'Unable to synchronize the Confluence draft.',
    };
  } finally {
    if (lockAcquired && !retainLock) {
      try {
      await storage.delete(lockKey);
      } catch (lockCleanupError) {
        logger.error(
          'Unable to release Confluence synchronization lock:',
          issueKey,
          lockCleanupError
        );
      }
    }
  }
}


// ============================================================
// OPERATIONAL EVENT TRACKING
// ============================================================

// Classify an operation result without storing its potentially sensitive
// message or any expert-provided content in the operational event journal.
export function classifyOperationalResult(result) {
  if (result?.partialSuccess === true) {
    return {
      eventType: 'operation-partial',
      outcome: 'partial',
      errorCode: 'PARTIAL_COMPLETION',
      reconciliationRequired: true,
      stage: 'secondary-update',
    };
  }

  if (result?.alreadySynchronized === true) {
    return {
      eventType: 'operation-retried',
      outcome: 'retried',
      errorCode: null,
      reconciliationRequired: false,
      stage: 'idempotent-retry',
    };
  }

  if (
    result?.conflict === true ||
    /version conflict|changed during|stale version/i.test(
      String(result?.message ?? '')
    )
  ) {
    return {
      eventType: 'operation-conflict',
      outcome: 'conflict',
      errorCode: 'VERSION_CONFLICT',
      reconciliationRequired: false,
      stage: 'version-check',
    };
  }

  if (
    result?.inProgress === true ||
    result?.alreadyExists === true ||
    result?.alreadyReviewed === true ||
    result?.changesAlreadyRequested === true
  ) {
    return {
      eventType: 'operation-blocked',
      outcome: 'blocked',
      errorCode: 'OPERATION_BLOCKED',
      reconciliationRequired: false,
      stage: 'precondition-check',
    };
  }

  if (result?.success === true) {
    return {
      eventType: 'operation-succeeded',
      outcome: 'succeeded',
      errorCode: null,
      reconciliationRequired: false,
      stage: 'completed',
    };
  }

  return {
    eventType: 'operation-failed',
    outcome: 'failed',
    errorCode: 'OPERATION_FAILED',
    reconciliationRequired: false,
    stage: 'operation',
  };
}

// Extract the project from the issue key. This is only used to partition
// events; the resolver independently verifies project access when reading.
export function getOperationalProjectContext(payload) {
  const issueKey =
    payload?.context?.jira?.issueKey ||
    payload?.issueKey;

  if (typeof issueKey !== 'string') {
    return null;
  }

  const normalizedIssueKey = issueKey.trim();
  const match = normalizedIssueKey.match(
    /^([A-Z][A-Z0-9_]*)-\d+$/
  );

  if (!match) {
    return null;
  }

  return {
    issueKey: normalizedIssueKey,
    projectKey: match[1],
  };
}

// Execute an existing operation and record its start and final outcome.
// A telemetry failure never changes the result of the original operation.
export async function executeTrackedOperation({
  payload,
  context,
  operation,
  implementation,
}, dependencies = {}) {
  // Injected in tests; Forge uses the real event store, random IDs and console.
  // Rovo actions pass the user as context.principal.accountId.
  context = normalizeInvocationContext(context);
  const recordEvent = dependencies.recordOperationalEvent ?? recordOperationalEvent;
  const idFactory = dependencies.idFactory ?? randomUUID;
  const logger = dependencies.logger ?? console;
  const projectContext = getOperationalProjectContext(payload);
  const actor = context?.accountId || null;
  // Confluence sync already uses a deterministic ID so an interrupted
  // update can be recognized safely on retry. Reuse that same ID for the
  // wrapper events instead of splitting one attempt across two timelines.
  const expectedSyncVersion = Number(payload?.expectedRecordVersion);
  const operationId =
    operation === 'confluence-sync' &&
    projectContext &&
    actor &&
    Number.isInteger(expectedSyncVersion) &&
    expectedSyncVersion >= 1
      ? getSyncOperationId(
          projectContext.issueKey,
          expectedSyncVersion,
          actor
        )
      : idFactory();

  // If the issue context is missing or invalid, preserve the original
  // operation behavior rather than blocking a valid existing workflow.
  if (!projectContext) {
    logger.warn(
      'Operational tracking skipped because project context is unavailable:',
      operation
    );

    return implementation(payload, context);
  }

  await recordEvent({
    projectKey: projectContext.projectKey,
    issueKey: projectContext.issueKey,
    operation,
    eventType: 'operation-started',
    outcome: 'started',
    operationId,
    actor,
    details: {
      stage: 'operation-started',
    },
  });

  try {
    const result = await implementation(payload, context);
    const classification = classifyOperationalResult(result);

    const message = String(result?.message ?? '');
    const httpMatch = message.match(/\bHTTP\s+(\d{3})\b/i);
    const httpStatus = httpMatch
      ? Number(httpMatch[1])
      : undefined;

    await recordEvent({
      projectKey: projectContext.projectKey,
      issueKey: projectContext.issueKey,
      operation,
      eventType: classification.eventType,
      outcome: classification.outcome,
      operationId,
      actor,
      recordVersion:
        Number.isInteger(result?.version)
          ? result.version
          : Number.isInteger(result?.recordVersion)
            ? result.recordVersion
            : null,
      details: {
        stage: classification.stage,
        errorCode: classification.errorCode,
        httpStatus,
        retryable:
          classification.outcome === 'partial' ||
          (httpStatus !== undefined && httpStatus >= 500),
        reconciliationRequired:
          classification.reconciliationRequired,
      },
    });

    return result;
  } catch (error) {
    // Some implementations may throw rather than return { success: false }.
    // Record the failure, then preserve the original thrown error.
    const message = String(error?.message ?? '');
    const httpMatch = message.match(/\bHTTP\s+(\d{3})\b/i);
    const httpStatus = httpMatch
      ? Number(httpMatch[1])
      : undefined;

    await recordEvent({
      projectKey: projectContext.projectKey,
      issueKey: projectContext.issueKey,
      operation,
      eventType: 'operation-failed',
      outcome: 'failed',
      operationId,
      actor,
      details: {
        stage: 'uncaught-operation-error',
        errorCode: 'UNCAUGHT_OPERATION_ERROR',
        httpStatus,
        retryable:
          httpStatus !== undefined && httpStatus >= 500,
        reconciliationRequired: false,
      },
    });

    throw error;
  }
}

// ============================================================
// EXPORTED TRACKED OPERATIONS
// ============================================================

// Keep the original Forge manifest handler names unchanged.
// These wrappers add telemetry without changing the existing business logic.

export async function captureExpertHandover(payload, context) {
  return executeTrackedOperation({
    payload,
    context,
    operation: 'expert-capture',
    implementation: captureExpertHandoverImpl,
  });
}

export async function reviewExpertHandover(payload, context) {
  return executeTrackedOperation({
    payload,
    context,
    operation: 'expert-review',
    implementation: reviewExpertHandoverImpl,
  });
}

export async function reviseExpertHandover(payload, context) {
  return executeTrackedOperation({
    payload,
    context,
    operation: 'expert-revision',
    implementation: reviseExpertHandoverImpl,
  });
}

export async function publishHandoverToConfluence(payload, context) {
  return executeTrackedOperation({
    payload,
    context,
    operation: 'confluence-publish',
    implementation: publishHandoverToConfluenceImpl,
  });
}

export async function synchronizeHandoverToConfluence(payload, context) {
  return executeTrackedOperation({
    payload,
    context,
    operation: 'confluence-sync',
    implementation: synchronizeHandoverToConfluenceImpl,
  });
}


