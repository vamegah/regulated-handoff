// Issue context panel: the "Handover progress" panel in the right-hand
// sidebar of a Jira issue. It is read-only. It shows how many of the five
// sections are answered, what the Expert Handover agent is waiting for, what
// the handover has produced, and the latest lifecycle events.
//
// It reads the same two issue properties as the issue panel, as the signed-in
// user (requestJira from @forge/bridge), so Jira applies that user's
// permissions. It needs no resolver and no extra scopes.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Icon,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  User,
  xcss,
} from '@forge/react';
import { requestJira, rovo, view } from '@forge/bridge';
import { readIssueProperty } from '../services/jira-issue-properties.js';
import {
  buildActivityFeed,
  countAnsweredSections,
  describeAgentStatus,
  describeArtifacts,
  HANDOVER_FIELDS,
  ROVO_AGENT,
} from '../domain/panel-view.js';

const PROPERTY_KEY = 'regulated-handoff-context.record.v1';
const CAPTURE_PROPERTY_KEY = 'regulated-handoff-context.capture.v1';

// Atlassian design tokens only, so the panel follows Jira's themes.
const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'radius.medium',
  padding: 'space.150',
});

const dotStyle = {
  width: '8px',
  height: '8px',
  borderRadius: 'radius.full',
};

function CardTitle({ icon, title, children }) {
  return (
    <Inline spread="space-between" alignBlock="center" space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Icon glyph={icon} label="" color="color.icon.brand" size="small" />
        <Heading size="xsmall">{title}</Heading>
      </Inline>
      {children}
    </Inline>
  );
}

const App = () => {
  const [issueKey, setIssueKey] = useState('');
  const [record, setRecord] = useState(null);
  const [pendingCapture, setPendingCapture] = useState(null);
  const [rovoEnabled, setRovoEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const context = await view.getContext();
        const currentIssueKey = context?.extension?.issue?.key;

        if (!currentIssueKey) {
          throw new Error('Could not identify the current Jira issue.');
        }

        const [storedRecord, captureRequest] = await Promise.all([
          readIssueProperty(requestJira, currentIssueKey, PROPERTY_KEY),
          readIssueProperty(requestJira, currentIssueKey, CAPTURE_PROPERTY_KEY),
        ]);

        if (!active) return;

        setIssueKey(currentIssueKey);
        setRecord(storedRecord);
        setPendingCapture(captureRequest);

        try {
          const enabled = await rovo.isEnabled();
          if (active) setRovoEnabled(enabled === true);
        } catch (rovoError) {
          console.warn('Rovo availability unknown:', rovoError?.message);
        }
      } catch (loadError) {
        if (active) {
          setError(loadError?.message || 'The handover progress could not be read.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    load();

    return () => {
      active = false;
    };
  }, []);

  const openAgent = async () => {
    try {
      await rovo.open({
        type: 'forge',
        agentKey: ROVO_AGENT.key,
        agentName: ROVO_AGENT.name,
        prompt: `Show the expert handover status for ${issueKey}.`,
      });
    } catch (rovoError) {
      setError(rovoError?.message || 'Rovo could not be opened.');
    }
  };

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text size="small">Loading handover progress…</Text>
      </Inline>
    );
  }

  // Fail closed: an unreadable record must not look like an empty handover.
  if (error && !issueKey) {
    return (
      <SectionMessage appearance="error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  const sections = record?.sections || {};
  const answered = countAnsweredSections(sections);
  const agent = describeAgentStatus(record, pendingCapture);
  const artifacts = describeArtifacts(record);
  const activity = buildActivityFeed(record, pendingCapture, 5);

  return (
    <Stack space="space.200">
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {/* How many of the five sections have saved answers */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <CardTitle icon="graph-line" title="Handover progress" />
          <Inline space="space.100" alignBlock="baseline">
            <Heading size="large">{answered}/5</Heading>
            <Text size="small" color="color.text.subtle">sections answered</Text>
          </Inline>
          <ProgressBar
            value={answered / HANDOVER_FIELDS.length}
            appearance={answered === HANDOVER_FIELDS.length ? 'success' : 'default'}
            ariaLabel={`${answered} of 5 sections answered`}
          />
          <Stack space="space.075">
            {HANDOVER_FIELDS.map((field) => {
              const done = typeof sections[field.name] === 'string' && sections[field.name].trim().length > 0;

              return (
                <Inline key={field.name} space="space.100" alignBlock="center">
                  <Icon
                    glyph={done ? 'check-circle' : 'radio'}
                    label={done ? 'Answered' : 'Not answered'}
                    size="small"
                    color={done ? 'color.icon.success' : 'color.icon.subtle'}
                  />
                  <Text size="small">{field.label}</Text>
                </Inline>
              );
            })}
          </Stack>
        </Stack>
      </Box>

      {/* What the agent is waiting for */}
      <Box xcss={cardStyle}>
        <Stack space="space.100">
          <CardTitle icon="ai-agent" title="Agent" />
          <Inline spread="space-between" alignBlock="center" space="space.100">
            <Text weight="semibold" size="small">Expert Handover (Rovo)</Text>
            <Lozenge appearance={agent.appearance}>{agent.label}</Lozenge>
          </Inline>
          <Text size="small" color="color.text.subtle">{agent.detail}</Text>
          {agent.time ? (
            <Text size="small" color="color.text.subtlest">{agent.time}</Text>
          ) : null}
          {rovoEnabled ? (
            <Box>
              <Button iconBefore="ai-agent" onClick={openAgent}>
                Open in Rovo
              </Button>
            </Box>
          ) : null}
        </Stack>
      </Box>

      {/* What the handover has produced */}
      <Box xcss={cardStyle}>
        <Stack space="space.100">
          <CardTitle icon="page" title="Handover artifacts" />
          {artifacts.map((item) => (
            <Inline key={item.key} spread="space-between" alignBlock="center" space="space.100">
              <Inline space="space.075" alignBlock="center">
                <Icon glyph={item.key === 'confluence' ? 'page' : 'document'} label="" size="small" />
                {item.href ? (
                  <Link href={item.href} openNewTab>{item.label}</Link>
                ) : (
                  <Text size="small">{item.label}</Text>
                )}
              </Inline>
              <Lozenge appearance={item.appearance}>{item.status}</Lozenge>
            </Inline>
          ))}
        </Stack>
      </Box>

      {/* The latest lifecycle events on this issue */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <CardTitle icon="recent" title="Activity" />
          {activity.length === 0 ? (
            <Text size="small" color="color.text.subtle">No handover activity yet.</Text>
          ) : (
            activity.map((item) => (
              <Inline key={item.key} space="space.100" alignBlock="start">
                <Box paddingBlockStart="space.050">
                  <Box xcss={{ ...dotStyle, backgroundColor: item.token }} />
                </Box>
                <Stack space="space.025">
                  <Text size="small" weight="semibold">{item.title}</Text>
                  {item.actor ? (
                    <Text size="small" color="color.text.subtle">
                      by <User accountId={item.actor} />
                    </Text>
                  ) : null}
                  <Text size="small" color="color.text.subtlest">{item.time}</Text>
                </Stack>
              </Inline>
            ))
          )}
        </Stack>
      </Box>
    </Stack>
  );
};

ForgeReconciler.render(<App />);
