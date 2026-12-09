import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  DonutChart,
  Heading,
  Icon,
  Inline,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RadioGroup,
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  TextArea,
  Tooltip,
  User,
  xcss,
} from '@forge/react';
import { requestJira, rovo, view } from '@forge/bridge';
import { getIssuePanelRecordAccess, saveIssuePanelDraft } from '../services/issue-panel-drafts.js';
import { readIssueProperty } from '../services/jira-issue-properties.js';
import { startManualCaptureRequest } from '../services/capture-requests.js';
import { saveProfileChoice } from '../services/profile-choice.js';
import { readIssueClassification } from '../services/issue-classification.js';
import { readTextInputValue } from '../domain/form-input.js';
import {
  buildActivityFeed,
  countAnsweredSections,
  describeAgentStatus,
  describeArtifacts,
  describeExpertRecord,
  describeHandoverStage,
  describePendingRequest,
  describeProgressChart,
  describeStepStatus,
  formatRelativeTime,
  formatTimestamp,
  getSectionStatus,
  HANDOVER_FIELDS,
  ROVO_AGENT,
  splitParagraphs,
} from '../domain/panel-view.js';
import {
  describeInterviewProfile,
  listProfileChoices,
  normalizeProfileChoice,
  PROFILE_AUTO,
  PROFILE_CHOICE_KEY,
  selectInterviewProfile,
  summarizeProfileName,
} from '../domain/interview-profiles.js';

// Card styles. UI Kit accepts only Atlassian design tokens here, so the
// panel follows Jira's light and dark themes automatically.
const cardStyle = xcss({
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

// Two-column desktop layout matching the enterprise reference: a wide
// interview workspace and a compact governance sidebar. The sidebar stays
// visually distinct while the main column receives the remaining width.
// The sidebar is 35% with a 380px minimum so the progress card has at
// least 348px inside its 16px padding: the 160px donut, a 12px gap and the
// checklist (about 175px) fit side by side.
// overflowX hidden keeps anything wider than the column from running into
// the side column, as UI Kit's ProgressTracker line once did.
const mainColumnStyle = xcss({ width: '63%', minWidth: '0px', flexGrow: '1', overflowX: 'hidden' });
// The step row: four equal columns, each a dot with its label centred under
// it. Each column draws half a line on each side of its dot, so the halves
// join into one line from the first dot to the last, level with the dots.
// The first column has no left half and the last no right half.
const trackerStyle = xcss({ width: '100%', maxWidth: '100%', overflowX: 'hidden' });
const stepColumnStyle = xcss({ width: '25%', minWidth: '0px' });
const stepLineRowStyle = xcss({ width: '100%' });
const halfLineStyle = xcss({ width: '1px', flexGrow: '1', height: '2px' });
// Box takes borderColor only through xcss, so each dot state is its own
// style: a done step is a filled blue dot, the current step a blue ring, a
// later step a grey ring.
const stepDotBase = {
  width: '16px',
  minWidth: '16px',
  height: '16px',
  borderRadius: 'radius.full',
  borderStyle: 'solid',
  borderWidth: 'border.width.selected',
};
const stepDotStyles = {
  visited: xcss({ ...stepDotBase, borderColor: 'color.border.brand', backgroundColor: 'color.background.brand.bold' }),
  current: xcss({ ...stepDotBase, borderColor: 'color.border.brand', backgroundColor: 'elevation.surface' }),
  unvisited: xcss({ ...stepDotBase, borderColor: 'color.border', backgroundColor: 'elevation.surface' }),
};
const sideColumnStyle = xcss({ width: '35%', minWidth: '380px' });

// The vertical line between two dots in the activity list. It grows to fill
// the height of its row, so it meets the next dot.
const timelineLineStyle = xcss({
  width: '2px',
  minHeight: '16px',
  flexGrow: '1',
  backgroundColor: 'color.background.neutral',
});

// Plain object: combined with a colour token per activity dot.
const activityDotStyle = {
  width: '8px',
  height: '8px',
  borderRadius: 'radius.full',
};

const sectionRowStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.150',
});

// One label and value on a line, for the saved-record summary.
function SummaryRow({ label, value }) {
  return (
    <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
      <Text color="color.text.subtle">{label}</Text>
      <Text weight="medium">{value}</Text>
    </Inline>
  );
}

// Icon and title at the top of a card.
function CardTitle({ icon, title }) {
  return (
    <Inline space="space.100" alignBlock="center">
      <Icon glyph={icon} label="" color="color.icon.brand" />
      <Heading size="small">{title}</Heading>
    </Inline>
  );
}

// A card's title with an optional small action on the right ("View details
// ->"), as in the mockup. The title takes the room that is left, so the action
// stays on the same line in the narrow side column.
function CardHeader({ icon, title, actionLabel, onAction }) {
  return (
    <Inline spread="space-between" alignBlock="center" space="space.050">
      <Box xcss={growTextStyle}>
        <CardTitle icon={icon} title={title} />
      </Box>
      {actionLabel ? (
        <Button appearance="subtle" spacing="compact" iconAfter="arrow-right" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </Inline>
  );
}

// Text that takes the room left in a row and wraps inside it, so the item
// next to it (a tag, a time, a button) keeps its own width.
const growTextStyle = xcss({ width: '1px', minWidth: '0px', flexGrow: '1' });

// Side-column pieces: the count beside the checklist, the agent's time, and
// an artifact row with a thin border as in the mockup.
const timeColumnStyle = xcss({ minWidth: '64px', textAlign: 'right' });
const artifactRowStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.100',
});

// An empty circle for a section that is not started.
const emptyCircleStyle = xcss({
  width: '14px',
  height: '14px',
  borderRadius: 'radius.full',
  borderStyle: 'solid',
  borderWidth: 'border.width.selected',
  borderColor: 'color.border.bold',
});

function StatusMark({ status }) {
  if (status.key === 'not-started') {
    return <Box xcss={emptyCircleStyle} />;
  }

  return <Icon glyph={status.icon} label="" size="small" color={status.iconColor} />;
}

// A line segment is blue when both of its ends are reached.
function lineColour(reached) {
  return reached ? 'color.background.brand.bold' : 'color.background.neutral';
}

// The handover steps (Interview, Captured, Confluence draft, Reviewed) with
// the line level with the dots, from the first dot to the last.
function StepRow({ steps }) {
  const reached = steps.map((step) => step.status === 'visited' || step.status === 'current');

  return (
    <Box xcss={trackerStyle}>
      <Inline space="space.0" alignBlock="start">
        {steps.map((step, index) => {
          const dotStyle = stepDotStyles[step.status] ?? stepDotStyles.unvisited;
          const leftReached = index > 0 && reached[index - 1] && reached[index];
          const rightReached = index < steps.length - 1 && reached[index] && reached[index + 1];

          return (
            <Box key={step.id} xcss={stepColumnStyle}>
              <Stack space="space.075" alignInline="center">
                <Box xcss={stepLineRowStyle}>
                  <Inline space="space.0" alignBlock="center">
                    <Box
                      xcss={halfLineStyle}
                      backgroundColor={index === 0 ? undefined : lineColour(leftReached)}
                    />
                    <Box xcss={dotStyle} />
                    <Box
                      xcss={halfLineStyle}
                      backgroundColor={index === steps.length - 1 ? undefined : lineColour(rightReached)}
                    />
                  </Inline>
                </Box>
                <Text
                  size="small"
                  weight={step.status === 'current' ? 'bold' : 'regular'}
                  color={step.status === 'unvisited' ? 'color.text.subtle' : 'color.text'}
                >
                  {step.label}
                </Text>
              </Stack>
            </Box>
          );
        })}
      </Inline>
    </Box>
  );
}

// The answer row: number, title, question, then status and chevron, on one
// line when there is room (as in the mockup). As the panel narrows, the
// question drops under the title first, then the status under the text. The
// status box never shrinks, so "Not started" stays on one line.
const rowTextStyle = xcss({ width: '1px', minWidth: '200px', flexGrow: '1' });
const rowTitleStyle = xcss({ width: '180px', minWidth: '150px' });
const rowQuestionStyle = xcss({ width: '1px', minWidth: '180px', flexGrow: '1' });
const rowStatusStyle = xcss({ width: '150px', minWidth: '150px' });

function SectionRow({ number, field, question, status, isOpen, onToggle, children }) {
  return (
    <Box xcss={sectionRowStyle}>
      <Stack space="space.150">
        <Inline alignBlock="center" space="space.150" shouldWrap>
          <Box xcss={rowTextStyle}>
            <Inline space="space.150" alignBlock="center">
              <Badge appearance="primary">{number}</Badge>
              <Box xcss={growTextStyle}>
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Box xcss={rowTitleStyle}>
                    <Text weight="semibold">{field.label}</Text>
                  </Box>
                  <Box xcss={rowQuestionStyle}>
                    <Text size="small" color="color.text.subtle">{question}</Text>
                  </Box>
                </Inline>
              </Box>
            </Inline>
          </Box>
          <Box xcss={rowStatusStyle}>
            <Inline spread="space-between" alignBlock="center" space="space.100">
              <Inline space="space.075" alignBlock="center">
                <StatusMark status={status} />
                <Text size="small">{status.label}</Text>
              </Inline>
              <Tooltip content={isOpen ? 'Hide the answer' : 'Show the answer'}>
                <Button
                  appearance="subtle"
                  spacing="compact"
                  iconBefore={isOpen ? 'chevron-up' : 'chevron-down'}
                  onClick={onToggle}
                />
              </Tooltip>
            </Inline>
          </Box>
        </Inline>
        {isOpen ? children : null}
      </Stack>
    </Box>
  );
}

// The activity events as a timeline: a coloured dot per event with a line
// down to the next one. Used in the activity card and in its dialog.
function ActivityTimeline({ items }) {
  return (
    <Stack space="space.0">
      {items.map((item, index) => (
        <Inline key={item.key} space="space.100" alignBlock="stretch">
          <Stack space="space.025" alignInline="center">
            <Box paddingBlockStart="space.050">
              <Box xcss={{ ...activityDotStyle, backgroundColor: item.token }} />
            </Box>
            {index < items.length - 1 ? <Box xcss={timelineLineStyle} /> : null}
          </Stack>
          <Box paddingBlockEnd={index < items.length - 1 ? 'space.150' : 'space.0'}>
            <Stack space="space.025">
              <Text size="small" weight="semibold">{item.title}</Text>
              {item.actor ? (
                <Text size="small" color="color.text.subtle">
                  by <User accountId={item.actor} />
                </Text>
              ) : null}
              <Text size="small" color="color.text.subtlest">{item.time}</Text>
            </Stack>
          </Box>
        </Inline>
      ))}
    </Stack>
  );
}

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

function trimmedValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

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
  // The issue's labels and type, and a manual profile choice if one is saved.
  const [classification, setClassification] = useState(null);
  const [profileChoice, setProfileChoice] = useState(null);
  // Which dialog is open: 'profile', 'progress', 'activity', or none.
  const [dialog, setDialog] = useState(null);
  const [profileDraft, setProfileDraft] = useState(PROFILE_AUTO);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  // Whether this site has Rovo, so the "Open Rovo Agent" button can work.
  const [rovoEnabled, setRovoEnabled] = useState(false);
  // The section row that is open. Only one is open at a time, and all start
  // closed as in the mockup; the chevron opens one.
  const [openSection, setOpenSection] = useState(null);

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

        // Show the interview profile until an expert record exists. A
        // failure here must not block the panel, so it is handled separately.
        if (!record || record.recordType === 'expert-handover-draft') {
          try {
            const classification = await readIssueClassification(
              currentIssueKey,
              { requestJira }
            );

            // A saved manual choice replaces the label matching. An unreadable
            // choice leaves the automatic profile in place.
            let choice = null;

            try {
              choice = await readIssueProperty(requestJira, currentIssueKey, PROFILE_CHOICE_KEY);
            } catch (choiceError) {
              console.warn('Interview profile choice unavailable:', choiceError?.message);
            }

            if (active) {
              setClassification(classification);
              setProfileChoice(choice);
              setInterviewProfile(selectInterviewProfile({ ...classification, choice }));
            }
          } catch (profileError) {
            console.warn('Interview profile unavailable:', profileError?.message);
          }
        }

        // The Rovo button is optional: a site without Rovo still works.
        try {
          const enabled = await rovo.isEnabled();
          if (active) setRovoEnabled(enabled === true);
        } catch (rovoError) {
          console.warn('Rovo availability unknown:', rovoError?.message);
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

  // Discard unsaved edits and show the saved answers again.
  const cancelChanges = () => {
    setForm({
      ...EMPTY_FORM,
      ...(existingRecord?.sections || {}),
    });
    setMessage('');
    setError('');
  };

  const openDialog = (name) => {
    setProfileError('');
    setDialog(name);
  };

  const closeDialog = () => {
    if (!savingProfile) {
      setDialog(null);
    }
  };

  const openProfileDialog = () => {
    setProfileDraft(normalizeProfileChoice(profileChoice)?.profileId ?? PROFILE_AUTO);
    openDialog('profile');
  };

  // Save the chosen profile as an issue property, as this user. Rovo reads it
  // the next time it asks for the interview questions.
  const saveProfile = async () => {
    try {
      setSavingProfile(true);
      setProfileError('');

      const result = await saveProfileChoice({
        requestJira,
        issueKey,
        accountId,
        profileId: profileDraft,
      });

      setProfileChoice(result.choice);
      setInterviewProfile(selectInterviewProfile({ ...classification, choice: result.choice }));
      setDialog(null);
      setError('');
      setMessage(
        normalizeProfileChoice(result.choice)
          ? 'Interview profile updated. The Expert Handover agent uses these questions from now on.'
          : 'The interview profile follows the issue labels and type again.'
      );
    } catch (err) {
      setProfileError(err.message || 'The interview profile could not be saved.');
    } finally {
      setSavingProfile(false);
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

  // Open Rovo with the Expert Handover agent and a prompt for this issue.
  const openAgent = async (prompt) => {
    try {
      await rovo.open({
        type: 'forge',
        agentKey: ROVO_AGENT.key,
        agentName: ROVO_AGENT.name,
        prompt,
      });
    } catch (rovoError) {
      setError(
        rovoError?.message ||
        'Rovo could not be opened. Open Rovo and select the Expert Handover agent.'
      );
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
  // Shown inside this panel because the issue view's sidebar does not show
  // app panels in every Jira project type (it did not in Jira Service
  // Management on the demo site).
  const answeredCount = countAnsweredSections(existingRecord?.sections);
  const agentStatus = describeAgentStatus(existingRecord, pendingCapture);
  const artifacts = describeArtifacts(existingRecord);
  const activity = buildActivityFeed(existingRecord, pendingCapture, 5);
  const allActivity = buildActivityFeed(existingRecord, pendingCapture, 50);
  const stage = describeHandoverStage(existingRecord, pendingCapture);
  const profileText = interviewProfile
    ? describeInterviewProfile(interviewProfile)
    : null;
  const savedSections = existingRecord?.sections || {};
  const hasUnsavedChanges = HANDOVER_FIELDS.some(
    (field) => trimmedValue(form[field.name]) !== trimmedValue(savedSections[field.name])
  );

  // Each section's status, shared by the answer rows and the progress card.
  const sectionStatuses = HANDOVER_FIELDS.map((field) => ({
    field,
    status: getSectionStatus(savedSections[field.name], form[field.name]),
  }));

  // The profile the labels and type give on their own, and the options shown
  // when someone edits the profile.
  const automaticProfile = classification
    ? selectInterviewProfile({ ...classification, choice: null })
    : null;
  const savedProfileId = normalizeProfileChoice(profileChoice)?.profileId ?? PROFILE_AUTO;
  const profileOptions = listProfileChoices().map((choice) => ({
    name: 'interviewProfile',
    value: choice.value,
    label: choice.label,
  }));

  const progressChart = describeProgressChart(answeredCount, HANDOVER_FIELDS.length);

  // The tailored question for a section, or the standard one.
  const questionFor = (field) =>
    interviewProfile?.questions?.find((item) => item.section === field.name)?.question ||
    field.description;

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="start" shouldWrap={false}>
        {/* Primary workspace: interview and five answers */}
        <Box xcss={mainColumnStyle}>
          <Stack space="space.200">
            {/* App identity and current issue context. */}
            <Stack space="space.050">
              <Heading size="large">Expert Handover</Heading>
              <Text size="small" color="color.text.subtle">
                Capture, validate and preserve the knowledge needed by the next owner.
                {issueKey ? ` Issue: ${issueKey}` : ''}
              </Text>
            </Stack>

            {/* Current lifecycle state */}
            <Inline spread="space-between" alignBlock="center" space="space.200" shouldWrap>
              <Text color="color.text.subtle">
                Regulated handover workflow
              </Text>
              <Lozenge appearance={stage.status.appearance} isBold>
                {stage.status.label}
              </Lozenge>
            </Inline>

            {/* Where the handover is: interview, captured, Confluence draft, review */}
            {stage.steps.length > 0 ? <StepRow steps={stage.steps} /> : null}

            {/* The one call to action while an interview is waiting */}
            {captureIsPending && !hasExpertRecord ? (
              <SectionMessage appearance="information">
                <Inline spread="space-between" alignBlock="center" space="space.200" shouldWrap>
                  <Stack space="space.075">
                    <Text weight="semibold">{pending.reason}</Text>
                    <Text>{pending.nextStep}</Text>
                    <Text size="small" color="color.text.subtle">
                      {pending.timeLabel}: {pending.time}
                    </Text>
                  </Stack>
                  {rovoEnabled ? (
                    <Button
                      appearance="primary"
                      iconBefore="ai-agent"
                      onClick={() => openAgent(`Conduct the expert handover interview for ${issueKey}.`)}
                    >
                      Open Rovo Agent
                    </Button>
                  ) : null}
                </Inline>
              </SectionMessage>
            ) : null}

            {/* Manual start for sites or projects without a Handover status */}
            {canStartInterview ? (
              <Box xcss={cardStyle}>
                <Inline spread="space-between" alignBlock="center" space="space.200" shouldWrap>
                  <Stack space="space.050">
                    <CardTitle icon="people" title="Start the expert interview" />
                    <Text size="small" color="color.text.subtle">
                      Use this when the issue does not move through a Handover
                      status. The Expert Handover agent in Rovo then asks the
                      five questions.
                    </Text>
                  </Stack>
                  <Button
                    appearance="primary"
                    isDisabled={startingInterview}
                    onClick={startInterview}
                  >
                    {startingInterview ? 'Starting...' : 'Start handover interview'}
                  </Button>
                </Inline>
              </Box>
            ) : null}

            {/* Which question wording Rovo will use, from the issue type and labels */}
            {interviewProfile && !hasExpertRecord ? (
              <Box xcss={cardStyle}>
                <Stack space="space.100">
                  <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
                    <CardTitle icon="document" title="Interview profile" />
                    <Button iconBefore="edit" onClick={openProfileDialog}>
                      Edit profile
                    </Button>
                  </Inline>
                  <Box>
                    {interviewProfile.regulationTags.length > 0 ? (
                      <TagGroup>
                        {interviewProfile.regulationTags.map((name) => (
                          <Tag key={name} text={name} />
                        ))}
                      </TagGroup>
                    ) : (
                      <Lozenge>
                        {interviewProfile.source === 'issue-type'
                          ? `${interviewProfile.issueKind} issue`
                          : 'Standard questions'}
                      </Lozenge>
                    )}
                  </Box>
                  <Text size="small" color="color.text.subtle">
                    {profileText.detail}
                  </Text>
                  {interviewProfile.choice?.setBy ? (
                    <Inline space="space.050" alignBlock="center" shouldWrap>
                      <Text size="small" color="color.text.subtlest">Chosen by</Text>
                      <User accountId={interviewProfile.choice.setBy} />
                      {interviewProfile.choice.setAt ? (
                        <Text size="small" color="color.text.subtlest">
                          on {formatTimestamp(interviewProfile.choice.setAt)}
                        </Text>
                      ) : null}
                    </Inline>
                  ) : null}
                </Stack>
              </Box>
            ) : null}

            {/* Summary of a saved expert record */}
            {hasExpertRecord ? (
              <Box xcss={cardStyle}>
                <Stack space="space.100">
                  <CardTitle icon="check-circle" title="Expert record" />
                  <SummaryRow label="Record version" value={recordSummary.version} />
                  <SummaryRow label="Review" value={recordSummary.reviewStatus} />
                  <SummaryRow label="Evidence" value={recordSummary.verificationStatus} />
                  <SummaryRow label="Captured" value={recordSummary.capturedAt} />
                  <SummaryRow
                    label="Confluence draft"
                    value={recordSummary.hasConfluenceDraft ? 'Linked' : 'Not created yet'}
                  />
                  <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
                    <Text size="small" color="color.text.subtle">
                      Review, revision and Confluence updates run through the
                      Expert Handover agent.
                    </Text>
                    {rovoEnabled ? (
                      <Button
                        iconBefore="ai-agent"
                        onClick={() => openAgent(`Summarise the expert handover for ${issueKey} and tell me what review is needed.`)}
                      >
                        Ask the agent
                      </Button>
                    ) : null}
                  </Inline>
                </Stack>
              </Box>
            ) : null}

            {/* Unknown record types are protected rather than overwritten. */}
            {hasUnknownRecord ? (
              <SectionMessage appearance="warning">
                <Text>
                  This issue has handover data in a format this version does not
                  recognise. Editing is disabled to protect it.
                </Text>
              </SectionMessage>
            ) : null}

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

            {/* The five answers, one row each */}
            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <Stack space="space.050">
                  <CardTitle
                    icon="comment"
                    title={isRecordLocked ? 'Expert answers' : 'Draft the five answers'}
                  />
                  <Text size="small" color="color.text.subtle">
                    {isRecordLocked
                      ? 'Read-only. Changes go through the authorised revision workflow.'
                      : isEditableDraft
                        ? 'A saved draft is loaded. It is not yet expert-confirmed.'
                        : 'Optional. The Rovo interview fills these in and asks the expert to confirm them.'}
                  </Text>
                </Stack>

                {sectionStatuses.map(({ field, status }, index) => {
                  const paragraphs = splitParagraphs(form[field.name]);

                  return (
                    <SectionRow
                      key={field.name}
                      number={index + 1}
                      field={field}
                      question={questionFor(field)}
                      status={status}
                      isOpen={openSection === field.name}
                      onToggle={() =>
                        setOpenSection((current) => (current === field.name ? null : field.name))
                      }
                    >
                      {isRecordLocked ? (
                        paragraphs.length > 0 ? (
                          <Stack space="space.075">
                            {paragraphs.map((paragraph, paragraphIndex) => (
                              <Text key={`${field.name}-${paragraphIndex}`}>{paragraph}</Text>
                            ))}
                          </Stack>
                        ) : (
                          <Text color="color.text.subtlest">No answer recorded.</Text>
                        )
                      ) : (
                        <TextArea
                          id={field.name}
                          name={field.name}
                          value={form[field.name]}
                          isDisabled={saving}
                          onChange={(event) => {
                            // UI Kit sends a change event, not the text. See form-input.js.
                            const text = readTextInputValue(event);

                            if (text !== null) {
                              updateField(field.name, text);
                            }
                          }}
                          placeholder="Enter the expert's response..."
                        />
                      )}
                    </SectionRow>
                  );
                })}

                {!isRecordLocked ? (
                  <Inline spread="space-between" alignBlock="center" space="space.150" shouldWrap>
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Button
                        appearance="primary"
                        isDisabled={saving}
                        onClick={saveHandover}
                      >
                        {saving ? 'Saving...' : 'Save handover draft'}
                      </Button>
                      <Button
                        isDisabled={saving || !hasUnsavedChanges}
                        onClick={cancelChanges}
                      >
                        Cancel
                      </Button>
                    </Inline>
                    {isEditableDraft ? (
                      <Text size="small" color="color.text.subtle">
                        Last saved: {formatTimestamp(existingRecord?.capturedAt)}
                      </Text>
                    ) : null}
                  </Inline>
                ) : null}
              </Stack>
            </Box>
          </Stack>
        </Box>

        {/* Right column: progress, agent, artifacts and activity. It drops
            below the left column when the panel is narrow. */}
        <Box xcss={sideColumnStyle}>
          <Stack space="space.200">
            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <CardHeader
                  icon="dashboard"
                  title="Handover progress"
                  actionLabel="View details"
                  onAction={() => openDialog('progress')}
                />
                {/* A donut of answered against unanswered sections, its count
                    under it, and the section checklist beside it. UI Kit's
                    DonutChart prints its own text in the hole (the total and
                    "Total value") at a fixed size, and no prop changes or
                    hides it. Seen live: the text fits a 124px hole and is cut
                    off in a 108px one, and a 148px ring in a 150px chart was
                    clipped at its top and left by the chart's own margin. So
                    the hole is 124px, the ring 140px across and the chart
                    160px wide, leaving 10px on each side. The checklist drops below only when the card is too
                    narrow for both. The chart is taller than wide to leave
                    room for its legend. */}
                <Inline space="space.150" alignBlock="center" shouldWrap>
                  <Stack space="space.050" alignInline="center">
                    <DonutChart
                      data={progressChart.data}
                      labelAccessor="label"
                      valueAccessor="count"
                      colorAccessor="label"
                      colorPalette={progressChart.palette}
                      width={160}
                      height={180}
                      innerRadius={62}
                      outerRadius={70}
                      hideMenu
                      showBorder={false}
                    />
                    <Text weight="semibold">{progressChart.summary} Completed</Text>
                  </Stack>
                  <Stack space="space.100">
                    {sectionStatuses.map(({ field, status }) => (
                      <Inline key={field.name} space="space.100" alignBlock="center">
                        <StatusMark status={status} />
                        <Text size="small">{field.label}</Text>
                      </Inline>
                    ))}
                  </Stack>
                </Inline>
              </Stack>
            </Box>

            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <CardHeader
                  icon="ai-agent"
                  title="Agent interactions"
                  actionLabel={rovoEnabled ? 'Open agent' : null}
                  onAction={() => openAgent(`What is the handover status for ${issueKey}?`)}
                />
                <Inline spread="space-between" alignBlock="start" space="space.100">
                  <Box xcss={growTextStyle}>
                    <Stack space="space.050">
                      <Inline space="space.075" alignBlock="center" shouldWrap>
                        <Text size="small" weight="semibold">{ROVO_AGENT.name} (Rovo)</Text>
                        <Lozenge appearance={agentStatus.appearance}>{agentStatus.label}</Lozenge>
                      </Inline>
                      <Text size="small" color="color.text.subtle">{agentStatus.detail}</Text>
                    </Stack>
                  </Box>
                  {agentStatus.at ? (
                    <Box xcss={timeColumnStyle}>
                      <Text size="small" color="color.text.subtlest">
                        {formatRelativeTime(agentStatus.at)}
                      </Text>
                    </Box>
                  ) : null}
                </Inline>
              </Stack>
            </Box>

            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <CardHeader icon="page" title="Handover artifacts" />
                {artifacts.map((item) => (
                  <Box key={item.key} xcss={artifactRowStyle}>
                    <Inline spread="space-between" alignBlock="center" space="space.100">
                      <Box xcss={growTextStyle}>
                        <Inline space="space.075" alignBlock="center">
                          <Icon glyph={item.key === 'confluence' ? 'page' : 'document'} label="" size="small" />
                          {item.href ? (
                            <Link href={item.href} openNewTab>{item.label}</Link>
                          ) : (
                            <Text size="small">{item.label}</Text>
                          )}
                        </Inline>
                      </Box>
                      <Lozenge appearance={item.appearance}>{item.status}</Lozenge>
                    </Inline>
                  </Box>
                ))}
              </Stack>
            </Box>

            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <CardHeader icon="info" title="Issue context" />
                <SummaryRow label="Project" value={issueKey ? issueKey.split('-')[0] : '—'} />
                <SummaryRow label="Issue" value={issueKey || '—'} />
                <SummaryRow
                  label="Governance profile"
                  value={interviewProfile?.regulationTags?.join(', ') || 'Standard'}
                />
                <Text size="small" color="color.text.subtle">
                  Context is read from the Jira issue and interview profile. This panel does not change issue fields.
                </Text>
              </Stack>
            </Box>

            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <CardHeader
                  icon="recent"
                  title="Activity"
                  actionLabel={allActivity.length > 0 ? 'View all activity' : null}
                  onAction={() => openDialog('activity')}
                />
                {activity.length === 0 ? (
                  <Text size="small" color="color.text.subtle">No handover activity yet.</Text>
                ) : (
                  <ActivityTimeline items={activity} />
                )}
              </Stack>
            </Box>
          </Stack>
        </Box>
      </Inline>

      {/* Edit profile: choose the question wording for this issue */}
      <ModalTransition>
        {dialog === 'profile' ? (
          <Modal onClose={closeDialog}>
            <ModalHeader>
              <ModalTitle>Edit interview profile</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  Choose which question wording the Expert Handover agent uses
                  for this issue. The five stored sections stay the same.
                </Text>
                <Text size="small" color="color.text.subtle">
                  Automatic currently gives: {summarizeProfileName(automaticProfile)}.
                </Text>
                <RadioGroup
                  options={profileOptions}
                  value={profileDraft}
                  isDisabled={savingProfile}
                  onChange={(event) => {
                    // UI Kit sends a change event, not the value. See form-input.js.
                    const value = readTextInputValue(event);

                    if (value) {
                      setProfileDraft(value);
                    }
                  }}
                />
                {profileError ? (
                  <SectionMessage appearance="error">
                    <Text>{profileError}</Text>
                  </SectionMessage>
                ) : null}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" isDisabled={savingProfile} onClick={closeDialog}>
                Cancel
              </Button>
              <Button
                appearance="primary"
                isDisabled={savingProfile || profileDraft === savedProfileId}
                onClick={saveProfile}
              >
                {savingProfile ? 'Saving...' : 'Save profile'}
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>

      {/* View details: the steps and the five sections */}
      <ModalTransition>
        {dialog === 'progress' ? (
          <Modal onClose={closeDialog}>
            <ModalHeader>
              <ModalTitle>Handover progress details</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.200">
                <Stack space="space.100">
                  <Heading size="small">Steps</Heading>
                  {stage.steps.length === 0 ? (
                    <Text color="color.text.subtle">
                      This record is not in a format this version recognises, so no steps are shown.
                    </Text>
                  ) : (
                    stage.steps.map((step) => {
                      const stepStatus = describeStepStatus(step.status);

                      return (
                        <Inline key={step.id} spread="space-between" alignBlock="center" space="space.100" shouldWrap>
                          <Text>{step.label}</Text>
                          <Lozenge appearance={stepStatus.appearance}>{stepStatus.label}</Lozenge>
                        </Inline>
                      );
                    })
                  )}
                </Stack>
                <Stack space="space.100">
                  <Heading size="small">The five sections</Heading>
                  {sectionStatuses.map(({ field, status }, index) => (
                    <Stack key={field.name} space="space.025">
                      <Inline space="space.100" alignBlock="center">
                        <StatusMark status={status} />
                        <Text weight="semibold">{index + 1}. {field.label}</Text>
                        <Text size="small" color="color.text.subtle">{status.label}</Text>
                      </Inline>
                      <Text size="small" color="color.text.subtle">{questionFor(field)}</Text>
                    </Stack>
                  ))}
                </Stack>
                <Text size="small" color="color.text.subtlest">
                  {answeredCount} of {HANDOVER_FIELDS.length} sections are saved. Text typed
                  but not yet saved shows as in progress and is not counted.
                </Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="primary" onClick={closeDialog}>Close</Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>

      {/* View all activity: every recorded event, newest first */}
      <ModalTransition>
        {dialog === 'activity' ? (
          <Modal onClose={closeDialog}>
            <ModalHeader>
              <ModalTitle>Handover activity</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <ActivityTimeline items={allActivity} />
            </ModalBody>
            <ModalFooter>
              <Button appearance="primary" onClick={closeDialog}>Close</Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>

      {/* One line instead of a warning box: what this record is not */}
      <Text size="small" color="color.text.subtlest">
        Expert statements only. Not verified evidence, a regulatory approval
        or a controlled quality record.
      </Text>
    </Stack>
  );
};

ForgeReconciler.render(<App />);
