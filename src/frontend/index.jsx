
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Label,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea,
} from '@forge/react';
import { requestJira, view } from '@forge/bridge';
import { getIssuePanelRecordAccess, saveIssuePanelDraft } from '../services/issue-panel-drafts.js';
import { readIssueProperty } from '../services/jira-issue-properties.js';
import { startManualCaptureRequest } from '../services/capture-requests.js';
import { readIssueClassification } from '../services/issue-classification.js';
import { readTextInputValue } from '../domain/form-input.js';
import {
  describeExpertRecord,
  describePendingRequest,
} from '../domain/panel-view.js';
import {
  describeInterviewProfile,
  selectInterviewProfile,
} from '../domain/interview-profiles.js';

// Keep these property keys stable across application versions.
const PROPERTY_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_PROPERTY_KEY = 'regulated-handoff-context.capture.v1';

const EMPTY_FORM = {
  decisionRationale: '',
  failureRisk: '',
  mitigation: '',
  verificationEvidence: '',
  outstandingKnowledge: '',
};

const FIELDS = [
  {
    name: 'decisionRationale',
    label: '1. Decision rationale',
    description:
      'Why was the current design, implementation, or approach chosen?',
  },
  {
    name: 'failureRisk',
    label: '2. Failure and risk',
    description:
      'What failure modes, hazards, or operational risks have been identified?',
  },
  {
    name: 'mitigation',
    label: '3. Mitigation and workaround',
    description:
      'What workaround or mitigation is currently in place? Include limitations.',
  },
  {
    name: 'verificationEvidence',
    label: '4. Verification evidence',
    description:
      'Which tests, measurements, or validation records support the mitigation?',
  },
  {
    name: 'outstandingKnowledge',
    label: '5. Outstanding knowledge',
    description:
      'What should the incoming owner know before changing or approving this work?',
  },
];

const App = () => {
  const [issueKey, setIssueKey] = useState('');
  const [issueId, setIssueId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [startingInterview, setStartingInterview] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const [existingRecord, setExistingRecord] = useState(null);
  const [pendingCapture, setPendingCapture] = useState(null);
  // Which question wording Rovo will use for this issue. Display only.
  const [interviewProfile, setInterviewProfile] = useState(null);

  const [loading, setLoading] = useState(true);
  // True when the issue or its handover data could not be read. The panel
  // then shows only the error: an empty form would look like "no handover
  // yet" when a record may exist that the user cannot see.
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Protect completed expert records and records with unknown schemas.
  const {
    isEditableDraft,
    hasExpertRecord,
    hasUnknownRecord,
    isLocked: isRecordLocked,
  } = getIssuePanelRecordAccess(existingRecord);

  const captureIsPending =
    pendingCapture?.status === 'pending';

  // Load the Jira issue, handover record, and pending capture request.
  useEffect(() => {
    let active = true;

    const loadHandover = async () => {
      try {
        setLoading(true);
        setError('');

        const context = await view.getContext();

        const currentIssueKey = context?.extension?.issue?.key;
        const currentAccountId = context?.accountId;

        if (!currentIssueKey) {
          throw new Error(
            'Could not identify the current Jira issue.'
          );
        }

        if (!active) return;

        setIssueKey(currentIssueKey);
        setIssueId(context?.extension?.issue?.id || '');
        setAccountId(currentAccountId || '');

        // Retrieve both properties independently.
        const [record, captureRequest] = await Promise.all([
          readIssueProperty(requestJira, currentIssueKey, PROPERTY_KEY),
          readIssueProperty(requestJira, currentIssueKey, CAPTURE_PROPERTY_KEY),
        ]);

        if (!active) return;

        setExistingRecord(record);
        setPendingCapture(captureRequest);

        // Show the interview profile only before a record exists. A failure
        // here must not block the panel, so it is handled separately.
        if (!record) {
          try {
            const classification = await readIssueClassification(
              currentIssueKey,
              { requestJira }
            );

            if (active) {
              setInterviewProfile(selectInterviewProfile(classification));
            }
          } catch (profileError) {
            console.warn('Interview profile unavailable:', profileError?.message);
          }
        }

        // Load previously saved answers into the form.
        if (record?.sections) {
          setForm({
            ...EMPTY_FORM,
            ...record.sections,
          });
        }
      } catch (err) {
        if (active) {
          setLoadFailed(true);
          setError(
            err.message ||
            'An unexpected error occurred while loading handover context.'
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    loadHandover();

    return () => {
      active = false;
    };
  }, []);

  // Update one section without overwriting the other answers.
  const updateField = (fieldName, value) => {
    if (isRecordLocked) return;

    setForm((previous) => ({
      ...previous,
      [fieldName]: value,
    }));

    setMessage('');
    setError('');
  };

  // Save a draft only when no completed or unknown record exists.
  const saveHandover = async () => {
    try {
      setSaving(true);
      setError('');
      setMessage('');

      // Recheck Jira immediately before writing so a concurrent record cannot
      // be overwritten by a stale issue panel.
      const result = await saveIssuePanelDraft({
        requestJira,
        issueKey,
        accountId,
        form,
        existingRecord,
        capturedAt: new Date().toISOString(),
        propertyKey: PROPERTY_KEY,
      });

      if (!result.saved) {
        setExistingRecord(result.latestRecord);
        throw new Error(result.conflict.message);
      }

      setExistingRecord(result.record);

      setMessage(
        'Handover draft saved successfully. It remains unverified and requires expert review.'
      );
    } catch (err) {
      setError(
        err.message ||
        'An unexpected error occurred while saving.'
      );
    } finally {
      setSaving(false);
    }
  };

  // Start the interview without a "Handover" workflow status. This writes the
  // same pending request the Jira trigger writes; it collects no answers.
  const startInterview = async () => {
    try {
      setStartingInterview(true);
      setError('');
      setMessage('');

      const result = await startManualCaptureRequest({
        requestJira,
        issueKey,
        issueId,
        accountId,
        requestedAt: new Date().toISOString(),
        recordPropertyKey: PROPERTY_KEY,
        capturePropertyKey: CAPTURE_PROPERTY_KEY,
      });

      if (result.request) {
        setPendingCapture(result.request);
      }

      if (result.started) {
        setMessage(
          'Interview requested. Open Rovo and select the Expert Handover agent to begin.'
        );
      } else if (result.reason === 'existing-request') {
        setMessage('An interview request already exists for this issue.');
      } else {
        setError(
          'A handover record already exists for this issue. Reload the panel to see it.'
        );
      }
    } catch (err) {
      setError(
        err.message || 'An unexpected error occurred while starting the interview.'
      );
    } finally {
      setStartingInterview(false);
    }
  };

  // Offer the manual start only when nothing exists yet for this issue.
  const canStartInterview = !existingRecord && !captureIsPending;

  if (loading) {
    return (
      <Stack space="space.200">
        <Spinner />
        <Text>Loading handover context...</Text>
      </Stack>
    );
  }

  // Fail closed: show the error only, with no form and no buttons.
  if (loadFailed) {
    return (
      <Stack space="space.200">
        <Heading size="large">
          Expert Handover Context
        </Heading>

        <SectionMessage appearance="error">
          <Stack space="space.100">
            <Text>{error}</Text>
            <Text>
              The handover data could not be read, so editing is disabled.
              Check that you can view this issue, then reload the page.
            </Text>
          </Stack>
        </SectionMessage>
      </Stack>
    );
  }

  const pending = describePendingRequest(pendingCapture);
  const recordSummary = describeExpertRecord(existingRecord);

  return (
    <Stack space="space.300">
      <Heading size="large">
        Expert Handover Context
      </Heading>

      <Text>
        Capture the knowledge an incoming engineer needs to safely
        understand and continue this work.
      </Text>

      <Text>Jira issue: {issueKey}</Text>

      {/* Pending interview, from the Handover status or the panel button */}
      {captureIsPending && !hasExpertRecord ? (
        <SectionMessage appearance="warning">
          <Stack space="space.100">
            <Heading size="medium">
              {pending.heading}
            </Heading>

            <Text>{pending.reason}</Text>

            <Text>{pending.nextStep}</Text>

            <Text>
              {pending.timeLabel}: {pending.time}
            </Text>
          </Stack>
        </SectionMessage>
      ) : null}

      {/* Which question wording Rovo will use, from the issue type and labels */}
      {interviewProfile && !existingRecord ? (
        <SectionMessage appearance="information">
          <Stack space="space.100">
            <Heading size="small">
              {describeInterviewProfile(interviewProfile).headline}
            </Heading>
            <Text>
              {describeInterviewProfile(interviewProfile).detail}
            </Text>
          </Stack>
        </SectionMessage>
      ) : null}

      {/* Manual start for sites or projects without a Handover status */}
      {canStartInterview ? (
        <SectionMessage appearance="discovery">
          <Stack space="space.100">
            <Heading size="medium">
              Start an expert interview
            </Heading>

            <Text>
              Use this when the issue is not moving through a Handover
              status. Rovo will then ask five questions tailored to the
              issue type and compliance label.
            </Text>

            <Button
              appearance="primary"
              isDisabled={startingInterview}
              onClick={startInterview}
            >
              {startingInterview ? 'Starting...' : 'Start handover interview'}
            </Button>
          </Stack>
        </SectionMessage>
      ) : null}

      {/* Existing completed expert record notification */}
      {hasExpertRecord ? (
        <SectionMessage appearance="info">
          <Stack space="space.100">
            <Heading size="medium">
              Existing expert handover record
            </Heading>

            <Text>
              An expert handover record already exists for this
              issue. This panel is displaying it in read-only mode
              to prevent accidental modification.
            </Text>

            <Text>Record version: {recordSummary.version}</Text>

            <Text>Review: {recordSummary.reviewStatus}</Text>

            <Text>Evidence: {recordSummary.verificationStatus}</Text>

            <Text>Captured: {recordSummary.capturedAt}</Text>

            <Text>
              Confluence draft:{' '}
              {recordSummary.hasConfluenceDraft ? 'Linked' : 'Not created yet'}
            </Text>

            <Text>
              To review, revise or update the Confluence draft, ask the
              Expert Handover agent in Rovo.
            </Text>
          </Stack>
        </SectionMessage>
      ) : null}

      {/* Unknown record types are protected rather than overwritten. */}
      {hasUnknownRecord ? (
        <SectionMessage appearance="warning">
          <Text>
            An existing Jira property uses an unrecognized handover
            record type. Editing and saving have been disabled to
            protect the existing data.
          </Text>
        </SectionMessage>
      ) : null}

      {/* Existing draft notification */}
      {isEditableDraft ? (
        <SectionMessage appearance="info">
          <Text>
            An existing handover draft was loaded. You can continue
            editing this draft. It is not independently verified.
          </Text>
        </SectionMessage>
      ) : null}

      <SectionMessage appearance="warning">
        <Text>
          This record contains expert-provided information. It is
          not independently verified evidence, a regulatory
          approval, or a substitute for controlled quality records.
        </Text>
      </SectionMessage>

      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {message ? (
        <SectionMessage appearance="success">
          <Text>{message}</Text>
        </SectionMessage>
      ) : null}

      {FIELDS.map((field) => (
        <Stack key={field.name} space="space.100">
          <Label labelFor={field.name}>
            {field.label}
          </Label>

          <Text>{field.description}</Text>

          <TextArea
            id={field.name}
            name={field.name}
            value={form[field.name]}
            isDisabled={isRecordLocked || saving}
            onChange={(event) => {
              // UI Kit sends a change event, not the text. See form-input.js.
              const text = readTextInputValue(event);

              if (text !== null) {
                updateField(field.name, text);
              }
            }}
            placeholder="Enter the expert's response..."
          />
        </Stack>
      ))}

      {!isRecordLocked ? (
        <Button
          appearance="primary"
          isDisabled={saving}
          onClick={saveHandover}
        >
          {saving ? 'Saving...' : 'Save handover draft'}
        </Button>
      ) : (
        <Text>
          This record is read-only in the issue panel.
        </Text>
      )}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
