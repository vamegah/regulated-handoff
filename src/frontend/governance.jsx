import React, {
    useCallback,
    useEffect,
    useMemo,
    useState,
} from 'react';

import ForgeReconciler, {
    Box,
    Button,
    DynamicTable,
    Heading,
    Icon,
    Inline,
    LineChart,
    Link,
    LinkButton,
    Lozenge,
    PieChart,
    SectionMessage,
    Spinner,
    Stack,
    Tab,
    TabList,
    TabPanel,
    Tabs,
    Text,
    Tooltip,
    useProductContext,
    xcss,
} from '@forge/react';

import { invoke, requestJira } from '@forge/bridge';
import { buildDashboard } from '../domain/governance-dashboard.js';
import {
    appendUniqueOperationalEvents,
    getDashboardLoadErrorMessage,
    getIncompleteScanMessage,
    getLifecycleAppearance,
    getOperationalEventFailureState,
} from '../domain/governance-ui.js';
import {
    buildComplianceChecks,
    buildLifecycleTrend,
    buildStatusDistribution,
    formatShortTimestamp,
    getEventDotToken,
    getRegulationNames,
    TREND_SERIES,
} from '../domain/governance-overview.js';
import { searchProjectIssues } from '../services/project-issue-search.js';

// ------------------------------------------------------------------
// Styles. UI Kit accepts only Atlassian design tokens, so the page follows
// Jira's light and dark themes. Widths are percentages so the two-column
// rows wrap into one column on narrow screens.
// ------------------------------------------------------------------

const card = {
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderRadius: 'radius.medium',
    padding: 'space.200',
};

const wideCardStyle = xcss({ ...card, width: '62%', minWidth: '420px' });
const narrowCardStyle = xcss({ ...card, width: '35%', minWidth: '300px' });
const fullCardStyle = xcss({ ...card, width: '100%' });

const metric = {
    backgroundColor: 'elevation.surface',
    borderColor: 'color.border',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'radius.medium',
    padding: 'space.150',
    width: '23%',
    minWidth: '150px',
};

const metricStyle = xcss(metric);
const metricHighlightStyle = xcss({
    ...metric,
    backgroundColor: 'color.background.warning',
    borderColor: 'color.border.warning',
});

const metricIconStyle = xcss({
    backgroundColor: 'color.background.accent.blue.subtlest',
    borderRadius: 'radius.medium',
    padding: 'space.075',
});

// Plain object: it is combined with a colour token per dot.
const dotStyle = {
    width: '10px',
    height: '10px',
    borderRadius: 'radius.full',
};

const chartColumnStyle = xcss({ width: '52%', minWidth: '180px' });
const legendColumnStyle = xcss({ width: '42%', minWidth: '160px' });

const eventCardStyle = xcss({
    backgroundColor: 'elevation.surface',
    borderColor: 'color.border',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'radius.medium',
    padding: 'space.150',
});

// ------------------------------------------------------------------
// Small building blocks
// ------------------------------------------------------------------

// Icon and title at the top of a card, with optional content on the right.
function CardHeader({ icon, title, children }) {
    return (
        <Inline spread="space-between" alignBlock="center" space="space.100">
            <Inline space="space.100" alignBlock="center">
                <Icon glyph={icon} label="" color="color.icon.brand" />
                <Heading size="small">{title}</Heading>
            </Inline>
            {children}
        </Inline>
    );
}

// One count with an icon. `highlight` marks a count that needs a look.
function MetricCard({ icon, label, value, highlight = false }) {
    return (
        <Box xcss={highlight ? metricHighlightStyle : metricStyle}>
            <Inline space="space.150" alignBlock="start">
                <Box xcss={metricIconStyle}>
                    <Icon
                        glyph={icon}
                        label={label}
                        size="small"
                        color={highlight ? 'color.icon.warning' : 'color.icon.brand'}
                    />
                </Box>
                <Stack space="space.050">
                    <Text size="small" color="color.text.subtle">{label}</Text>
                    <Heading size="large">{String(value)}</Heading>
                </Stack>
            </Inline>
        </Box>
    );
}

// A coloured dot for the chart legend and the event timeline, drawn with an
// Atlassian chart token so it follows the light and dark themes.
function Dot({ token }) {
    return <Box xcss={{ ...dotStyle, backgroundColor: token }} />;
}

function LegendRow({ group }) {
    return (
        <Inline spread="space-between" alignBlock="center" space="space.200">
            <Inline space="space.100" alignBlock="center">
                <Dot token={group.token} />
                <Text size="small">{group.label}</Text>
            </Inline>
            <Text size="small" weight="medium">
                {group.count} ({group.percent}%)
            </Text>
        </Inline>
    );
}

// Lifecycle events from the handover records, newest first.
function EventTimeline({ events }) {
    if (events.length === 0) {
        return (
            <Text color="color.text.subtle">
                No audit events were found in the scanned records.
            </Text>
        );
    }

    return (
        <Stack space="space.150">
            {events.map((event, index) => (
                <Inline
                    key={`${event.issueKey}-${event.timestamp}-${index}`}
                    space="space.150"
                    alignBlock="start"
                >
                    <Box paddingBlockStart="space.050">
                        <Dot token={getEventDotToken(event.event)} />
                    </Box>
                    <Stack space="space.025">
                        <Text size="small" weight="semibold">
                            {event.event} — {event.issueKey}
                        </Text>
                        <Text size="small" color="color.text.subtle">
                            {event.actor} · {formatShortTimestamp(event.timestamp)}
                        </Text>
                    </Stack>
                </Inline>
            ))}
        </Stack>
    );
}

const ATTENTION_OUTCOMES = ['failed', 'partial', 'conflict', 'blocked'];

function OperationalEventRow({ event }) {
    const needsAttention = ATTENTION_OUTCOMES.includes(event.outcome);

    return (
        <Box xcss={eventCardStyle}>
            <Stack space="space.075">
                <Inline spread="space-between" alignBlock="center" space="space.100">
                    <Text weight="semibold">{event.operation}</Text>
                    <Lozenge appearance={needsAttention ? 'removed' : 'success'}>
                        {event.outcome}
                    </Lozenge>
                </Inline>

                <Text size="small" color="color.text.subtle">
                    {event.issueKey || 'Project-level event'}
                    {' · '}
                    {event.eventType}
                    {' · '}
                    {event.actor || 'System'}
                    {' · '}
                    {formatShortTimestamp(event.timestamp)}
                </Text>

                {(event.details?.stage || event.details?.errorCode || event.details?.httpStatus) && (
                    <Text size="small">
                        {event.details?.stage ? `Stage: ${event.details.stage}` : ''}
                        {event.details?.errorCode ? ` · Error code: ${event.details.errorCode}` : ''}
                        {event.details?.httpStatus ? ` · HTTP ${event.details.httpStatus}` : ''}
                    </Text>
                )}

                {event.details?.reconciliationRequired && (
                    <Box>
                        <Lozenge appearance="moved" isBold>Reconciliation required</Lozenge>
                    </Box>
                )}

                <Text size="small" color="color.text.subtlest">
                    Operation ID: {event.operationId}
                </Text>
            </Stack>
        </Box>
    );
}

// Rows for the Items requiring attention table.
const ATTENTION_HEAD = {
    cells: [
        { key: 'issue', content: 'Issue' },
        { key: 'standard', content: 'Standard / regulation' },
        { key: 'jira', content: 'Jira status' },
        { key: 'lifecycle', content: 'Lifecycle status' },
        { key: 'updated', content: 'Last updated' },
        { key: 'actions', content: 'Actions' },
    ],
};

function buildAttentionRows(items) {
    return items.map((entry) => {
        const regulations = getRegulationNames(entry);

        return {
            key: entry.issueKey,
            cells: [
                {
                    key: 'issue',
                    content: <Link href={`/browse/${entry.issueKey}`}>{entry.issueKey}</Link>,
                },
                {
                    key: 'standard',
                    content: regulations.length > 0 ? regulations.join(', ') : '—',
                },
                {
                    key: 'jira',
                    content: <Lozenge>{entry.jiraStatus}</Lozenge>,
                },
                {
                    key: 'lifecycle',
                    content: (
                        <Inline space="space.050" shouldWrap>
                            <Lozenge appearance={getLifecycleAppearance(entry.lifecycleStatus)}>
                                {entry.lifecycleStatus}
                            </Lozenge>
                            {entry.overdueReasons.length > 0 && (
                                <Tooltip content={entry.overdueReasons.join(', ')}>
                                    <Lozenge appearance="removed" isBold>Overdue</Lozenge>
                                </Tooltip>
                            )}
                        </Inline>
                    ),
                },
                {
                    key: 'updated',
                    content: formatShortTimestamp(entry.updatedAt),
                },
                {
                    key: 'actions',
                    content: (
                        <LinkButton href={`/browse/${entry.issueKey}`}>
                            View
                        </LinkButton>
                    ),
                },
            ],
        };
    });
}

// ------------------------------------------------------------------
// Page
// ------------------------------------------------------------------

const TAB_LIFECYCLE_EVENTS = 1;

const App = () => {
    const context = useProductContext();

    const projectKey =
        context?.extension?.project?.key;

    const [dashboard, setDashboard] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [lastRefreshed, setLastRefreshed] = useState(null);
    const [scanComplete, setScanComplete] = useState(true);
    const [selectedTab, setSelectedTab] = useState(0);

    const [operationalEvents, setOperationalEvents] = useState([]);
    const [operationalEventError, setOperationalEventError] = useState('');
    const [operationalEventsHasMore, setOperationalEventsHasMore] = useState(false);
    const [operationalEventsCursor, setOperationalEventsCursor] = useState(null);
    const [operationalEventsLoadingMore, setOperationalEventsLoadingMore] = useState(false);
    const [operationalEventsRetrievedAt, setOperationalEventsRetrievedAt] = useState(null);

    const loadDashboard = useCallback(async () => {
        if (!projectKey) {
            return;
        }

        setLoading(true);
        setError('');
        setOperationalEventError('');
        setOperationalEvents([]);
        setOperationalEventsHasMore(false);
        setOperationalEventsCursor(null);

        try {
            // Lifecycle dashboard data from the project's issues.
            const result = await searchProjectIssues(projectKey, requestJira);

            const nextDashboard = buildDashboard(
                result.issues
            );

            setDashboard(nextDashboard);
            setScanComplete(result.complete);
            setLastRefreshed(new Date().toISOString());

            // Durable operational event feed.
            // This is deliberately independent of Jira issue scanning.
            try {
                const eventResult = await invoke(
                    'getProjectOperationalEvents',
                    { projectKey, limit: 25 }
                );

                if (eventResult?.success === false) {
                    throw new Error(
                        eventResult.message ||
                        'Unable to retrieve operational events.'
                    );
                }

                const events = Array.isArray(eventResult?.events)
                    ? eventResult.events
                    : [];

                events.sort(
                    (a, b) =>
                        new Date(b.timestamp).getTime() -
                        new Date(a.timestamp).getTime()
                );

                setOperationalEvents(events);
                setOperationalEventsHasMore(
                    eventResult?.hasMore === true
                );
                setOperationalEventsCursor(
                    eventResult?.nextCursor || null
                );
                setOperationalEventsRetrievedAt(
                    eventResult?.retrievedAt || new Date().toISOString()
                );
            } catch (eventLoadError) {
                console.error(
                    'Unable to load operational events:',
                    eventLoadError
                );

                const failedFeed = getOperationalEventFailureState(eventLoadError);
                setOperationalEvents(failedFeed.events);
                setOperationalEventsHasMore(failedFeed.hasMore);
                setOperationalEventsCursor(failedFeed.cursor);
                setOperationalEventsRetrievedAt(failedFeed.retrievedAt);
                setOperationalEventError(failedFeed.error);
            }
        } catch (loadError) {
            console.error(
                'Unable to load handover governance dashboard:',
                loadError
            );

            setError(getDashboardLoadErrorMessage(loadError));
        } finally {
            setLoading(false);
        }
    }, [projectKey]);

    const loadMoreOperationalEvents = useCallback(async () => {
        if (
            !projectKey ||
            !operationalEventsHasMore ||
            !operationalEventsCursor ||
            operationalEventsLoadingMore
        ) {
            return;
        }

        setOperationalEventsLoadingMore(true);
        setOperationalEventError('');

        try {
            const result = await invoke(
                'getProjectOperationalEvents',
                {
                    projectKey,
                    limit: 25,
                    cursor: operationalEventsCursor,
                }
            );

            if (result?.success === false) {
                throw new Error(
                    result.message || 'Unable to retrieve more operational events.'
                );
            }

            const nextEvents = Array.isArray(result?.events)
                ? result.events
                : [];

            setOperationalEvents((current) =>
                appendUniqueOperationalEvents(current, nextEvents)
            );
            setOperationalEventsHasMore(result?.hasMore === true);
            setOperationalEventsCursor(result?.nextCursor || null);
            setOperationalEventsRetrievedAt(
                result?.retrievedAt || new Date().toISOString()
            );
        } catch (loadMoreError) {
            console.error(
                'Unable to load more operational events:',
                loadMoreError
            );
            setOperationalEventError(
                loadMoreError.message ||
                'Unable to retrieve more operational events.'
            );
        } finally {
            setOperationalEventsLoadingMore(false);
        }
    }, [
        projectKey,
        operationalEventsHasMore,
        operationalEventsCursor,
        operationalEventsLoadingMore,
    ]);

    useEffect(() => {
        if (projectKey) {
            loadDashboard();
        }
    }, [projectKey, loadDashboard]);

    const metrics = dashboard?.metrics;

    const operationalEventMetrics = useMemo(() => {
        return operationalEvents.reduce(
            (counts, event) => {
                switch (event.outcome) {
                    case 'failed':
                        counts.failed += 1;
                        break;
                    case 'partial':
                        counts.partial += 1;
                        break;
                    case 'conflict':
                        counts.conflicts += 1;
                        break;
                    case 'blocked':
                        counts.blocked += 1;
                        break;
                    default:
                        break;
                }

                return counts;
            },
            {
                failed: 0,
                partial: 0,
                conflicts: 0,
                blocked: 0,
            }
        );
    }, [operationalEvents]);

    // Everything the Overview tab draws, derived once per load.
    const overview = useMemo(() => {
        if (!dashboard) return null;

        const distribution = buildStatusDistribution(dashboard.entries);

        return {
            distribution,
            chartData: distribution
                .filter((group) => group.count > 0)
                .map((group) => ({ label: group.label, count: group.count })),
            chartPalette: distribution.map((group) => ({ key: group.label, value: group.color })),
            trend: buildLifecycleTrend(dashboard.entries),
            checks: buildComplianceChecks({
                metrics: dashboard.metrics,
                scanComplete,
                operationalEventError,
            }),
            attentionRows: buildAttentionRows(dashboard.attentionItems),
        };
    }, [dashboard, scanComplete, operationalEventError]);

    if (!projectKey) {
        return (
            <Stack space="space.200">
                <Heading size="xlarge">
                    Handover Governance
                </Heading>
                <SectionMessage appearance="warning">
                    <Text>
                        The current Jira project context is unavailable.
                        Open this page from a Jira project.
                    </Text>
                </SectionMessage>
            </Stack>
        );
    }

    return (
        <Stack space="space.300">
            {/* Header: title, project, purpose, last refresh and the refresh button */}
            <Inline spread="space-between" alignBlock="start" space="space.200" shouldWrap>
                <Stack space="space.100">
                    {/* Jira shows the page title above this, from the manifest. */}
                    <Inline space="space.100" alignBlock="center">
                        <Lozenge>Project: {projectKey}</Lozenge>
                        <Tooltip content="Lifecycle and operational monitoring for this project. Read-only.">
                            <Icon glyph="info" label="About this page" size="small" />
                        </Tooltip>
                    </Inline>
                    <Text color="color.text.subtle">
                        Read-only lifecycle and operational monitoring. No
                        handover records are changed by this dashboard.
                    </Text>
                </Stack>

                <Inline space="space.150" alignBlock="center">
                    {lastRefreshed && (
                        <Inline space="space.050" alignBlock="center">
                            <Icon glyph="refresh" label="" size="small" color="color.icon.subtle" />
                            <Text size="small" color="color.text.subtle">
                                Last refreshed: {formatShortTimestamp(lastRefreshed)}
                            </Text>
                        </Inline>
                    )}
                    <Button
                        appearance="primary"
                        iconBefore="refresh"
                        onClick={loadDashboard}
                        isDisabled={loading}
                    >
                        {loading ? 'Refreshing…' : 'Refresh dashboard'}
                    </Button>
                </Inline>
            </Inline>

            {loading && !dashboard && (
                <Inline space="space.150" alignBlock="center">
                    <Spinner size="medium" />
                    <Text>Reading project issues and handover properties…</Text>
                </Inline>
            )}

            {error && (
                <SectionMessage appearance="error">
                    <Text>{error}</Text>
                </SectionMessage>
            )}

            {dashboard && overview && (
                <Tabs
                    id="handover-governance-tabs"
                    selected={selectedTab}
                    onChange={(index) => setSelectedTab(index)}
                >
                    <TabList>
                        <Tab>Overview</Tab>
                        <Tab>Lifecycle events</Tab>
                        <Tab>Operational monitoring</Tab>
                    </TabList>

                    {/* ---------------- Overview ---------------- */}
                    <TabPanel>
                        <Box paddingBlockStart="space.200">
                            <Stack space="space.200">
                                {!scanComplete && (
                                    <SectionMessage appearance="warning">
                                        <Text>
                                            {getIncompleteScanMessage(metrics.issuesScanned)}
                                        </Text>
                                    </SectionMessage>
                                )}

                                <Inline space="space.200" alignBlock="stretch" shouldWrap>
                                    <Box xcss={wideCardStyle}>
                                        <Stack space="space.200">
                                            <CardHeader icon="dashboard" title="Lifecycle overview" />
                                            <Inline space="space.150" shouldWrap>
                                                <MetricCard icon="issues" label="Issues scanned" value={metrics.issuesScanned} />
                                                <MetricCard icon="document" label="Handover records" value={metrics.handoverRecords} />
                                                <MetricCard icon="recent" label="Pending captures" value={metrics.pendingCaptures} />
                                                <MetricCard icon="people" label="Awaiting independent review" value={metrics.awaitingReview} />
                                                <MetricCard icon="refresh" label="Changes requested" value={metrics.changesRequested} />
                                                <MetricCard icon="documents" label="Revisions awaiting re-review" value={metrics.revisionsAwaitingReview} />
                                                <MetricCard icon="upload" label="Confluence sync pending" value={metrics.synchronizationPending} />
                                                <MetricCard
                                                    icon="lightbulb"
                                                    label="Records with outstanding knowledge"
                                                    value={metrics.knowledgeGaps}
                                                    highlight={metrics.knowledgeGaps > 0}
                                                />
                                                <MetricCard icon="check-circle" label="Synchronized records" value={metrics.synchronized} />
                                                <MetricCard
                                                    icon="calendar"
                                                    label="Overdue handovers"
                                                    value={metrics.overdue}
                                                    highlight={metrics.overdue > 0}
                                                />
                                            </Inline>
                                        </Stack>
                                    </Box>

                                    <Box xcss={narrowCardStyle}>
                                        <Stack space="space.200">
                                            <CardHeader icon="graph-line" title="Handover status">
                                                <Text size="small" color="color.text.subtle">
                                                    {metrics.issuesScanned} issues
                                                </Text>
                                            </CardHeader>
                                            <Inline space="space.200" alignBlock="center" shouldWrap>
                                                <Box xcss={chartColumnStyle}>
                                                    {overview.chartData.length > 0 ? (
                                                        <PieChart
                                                            data={overview.chartData}
                                                            labelAccessor="label"
                                                            valueAccessor="count"
                                                            colorAccessor="label"
                                                            colorPalette={overview.chartPalette}
                                                            height={220}
                                                            hideMenu
                                                            showBorder={false}
                                                        />
                                                    ) : (
                                                        <Text color="color.text.subtle">No issues were scanned.</Text>
                                                    )}
                                                </Box>
                                                <Box xcss={legendColumnStyle}>
                                                    <Stack space="space.100">
                                                        {overview.distribution.map((group) => (
                                                            <LegendRow key={group.key} group={group} />
                                                        ))}
                                                    </Stack>
                                                </Box>
                                            </Inline>
                                        </Stack>
                                    </Box>
                                </Inline>

                                <Inline space="space.200" alignBlock="stretch" shouldWrap>
                                    <Box xcss={wideCardStyle}>
                                        <Stack space="space.150">
                                            <CardHeader icon="graph-line" title="Lifecycle trend (last 14 days)" />
                                            <LineChart
                                                data={overview.trend}
                                                xAccessor={0}
                                                yAccessor={1}
                                                colorAccessor={2}
                                                colorPalette={TREND_SERIES.map((series) => ({ key: series.key, value: series.color }))}
                                                height={240}
                                                hideMenu
                                                showBorder={false}
                                            />
                                            <Text size="small" color="color.text.subtlest">
                                                Handover records: how many existed by the end of each
                                                day. Lifecycle events: audit entries written that day.
                                                Both come from timestamps on the records, in UTC.
                                            </Text>
                                        </Stack>
                                    </Box>

                                    <Box xcss={narrowCardStyle}>
                                        <Stack space="space.150">
                                            <CardHeader icon="shield" title="Compliance and governance">
                                                <Tooltip content="Facts this page can check. They are not a compliance or approval decision.">
                                                    <Icon glyph="info" label="About these checks" size="small" />
                                                </Tooltip>
                                            </CardHeader>
                                            {overview.checks.map((check) => (
                                                <Inline key={check.key} space="space.100" alignBlock="center">
                                                    <Icon
                                                        glyph={check.ok ? 'check-circle' : 'warning'}
                                                        label={check.ok ? 'OK' : 'Needs attention'}
                                                        color={check.ok ? 'color.icon.success' : 'color.icon.warning'}
                                                    />
                                                    <Text size="small">{check.label}</Text>
                                                </Inline>
                                            ))}
                                        </Stack>
                                    </Box>
                                </Inline>

                                <Inline space="space.200" alignBlock="stretch" shouldWrap>
                                    <Box xcss={wideCardStyle}>
                                        <Stack space="space.150">
                                            <CardHeader
                                                icon="warning"
                                                title={`Items requiring attention (${dashboard.attentionItems.length})`}
                                            />
                                            {dashboard.attentionItems.length === 0 ? (
                                                <Inline space="space.100" alignBlock="center">
                                                    <Icon glyph="check-circle" label="" color="color.icon.success" />
                                                    <Text color="color.text.subtle">
                                                        No handover items currently meet the attention criteria.
                                                    </Text>
                                                </Inline>
                                            ) : (
                                                <DynamicTable
                                                    head={ATTENTION_HEAD}
                                                    rows={overview.attentionRows}
                                                    rowsPerPage={10}
                                                    label="Items requiring attention"
                                                />
                                            )}
                                        </Stack>
                                    </Box>

                                    <Box xcss={narrowCardStyle}>
                                        <Stack space="space.150">
                                            <CardHeader icon="recent" title="Recent lifecycle events">
                                                <Button
                                                    appearance="subtle"
                                                    iconAfter="arrow-right"
                                                    onClick={() => setSelectedTab(TAB_LIFECYCLE_EVENTS)}
                                                >
                                                    View all events
                                                </Button>
                                            </CardHeader>
                                            <EventTimeline events={dashboard.recentEvents.slice(0, 5)} />
                                        </Stack>
                                    </Box>
                                </Inline>

                                <SectionMessage appearance="information">
                                    <Text>
                                        Monitoring is read-only. Evidence verification,
                                        independent review, expert revision, and Confluence
                                        synchronization stay in their own workflows. Aging
                                        thresholds are operational indicators, not regulatory
                                        approval criteria.
                                    </Text>
                                </SectionMessage>
                            </Stack>
                        </Box>
                    </TabPanel>

                    {/* ---------------- Lifecycle events ---------------- */}
                    <TabPanel>
                        <Box paddingBlockStart="space.200">
                            <Box xcss={fullCardStyle}>
                                <Stack space="space.150">
                                    <CardHeader icon="recent" title="Lifecycle events" />
                                    <Text size="small" color="color.text.subtle">
                                        The latest {dashboard.recentEvents.length} audit entries
                                        from the scanned handover records, newest first.
                                    </Text>
                                    <EventTimeline events={dashboard.recentEvents} />
                                </Stack>
                            </Box>
                        </Box>
                    </TabPanel>

                    {/* ---------------- Operational monitoring ---------------- */}
                    <TabPanel>
                        <Box paddingBlockStart="space.200">
                            <Stack space="space.200">
                                <Box xcss={fullCardStyle}>
                                    <Stack space="space.150">
                                        <CardHeader icon="stopwatch" title="Operational monitoring">
                                            {operationalEventsRetrievedAt && (
                                                <Text size="small" color="color.text.subtle">
                                                    Retrieved: {formatShortTimestamp(operationalEventsRetrievedAt)}
                                                </Text>
                                            )}
                                        </CardHeader>
                                        <Text size="small" color="color.text.subtle">
                                            Durable operational events from Forge storage. The feed is
                                            eventually consistent, and events expire after 365 days.
                                        </Text>

                                        {operationalEventError && (
                                            <SectionMessage appearance="warning">
                                                <Text>
                                                    Operational event feed unavailable: {operationalEventError}
                                                    {' '}The lifecycle dashboard is still available.
                                                </Text>
                                            </SectionMessage>
                                        )}

                                        {!operationalEventError && (
                                            <Inline space="space.150" shouldWrap>
                                                <MetricCard icon="error" label="Failed operations" value={operationalEventMetrics.failed} highlight={operationalEventMetrics.failed > 0} />
                                                <MetricCard icon="warning" label="Partial operations" value={operationalEventMetrics.partial} highlight={operationalEventMetrics.partial > 0} />
                                                <MetricCard icon="cross-circle" label="Version conflicts" value={operationalEventMetrics.conflicts} />
                                                <MetricCard icon="lock" label="Blocked operations" value={operationalEventMetrics.blocked} />
                                            </Inline>
                                        )}
                                    </Stack>
                                </Box>

                                {!operationalEventError && (
                                    operationalEvents.length === 0 ? (
                                        <Text color="color.text.subtle">
                                            No durable operational events were returned.
                                        </Text>
                                    ) : (
                                        <Stack space="space.100">
                                            {operationalEvents.map((event) => (
                                                <OperationalEventRow
                                                    key={event.eventId}
                                                    event={event}
                                                />
                                            ))}
                                        </Stack>
                                    )
                                )}

                                {!operationalEventError && operationalEventsHasMore && (
                                    <Box>
                                        <Button
                                            appearance="subtle"
                                            isDisabled={operationalEventsLoadingMore}
                                            onClick={loadMoreOperationalEvents}
                                        >
                                            {operationalEventsLoadingMore
                                                ? 'Loading more events…'
                                                : 'Load more operational events'}
                                        </Button>
                                    </Box>
                                )}
                            </Stack>
                        </Box>
                    </TabPanel>
                </Tabs>
            )}
        </Stack>
    );
};

ForgeReconciler.render(
    <React.StrictMode>
        <App />
    </React.StrictMode>
);
