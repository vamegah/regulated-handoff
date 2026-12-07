import React, {
    useCallback,
    useEffect,
    useMemo,
    useState,
} from 'react';

import ForgeReconciler, {
    Box,
    Button,
    Heading,
    Inline,
    Link,
    Lozenge,
    SectionMessage,
    Spinner,
    Stack,
    Text,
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
import { searchProjectIssues } from '../services/project-issue-search.js';

// Card styles use Atlassian design tokens only, so the page follows Jira's
// light and dark themes. They match the issue panel's cards.
const metricCardStyle = xcss({
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderRadius: 'border.radius',
    padding: 'space.200',
    minWidth: '180px',
});

const issueCardStyle = xcss({
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderRadius: 'border.radius',
    padding: 'space.150',
});

function Metric({ label, value }) {
    return (
        <Box xcss={metricCardStyle}>
            <Stack space="space.050">
                <Text size="small" color="color.text.subtle">{label}</Text>
                <Heading size="xlarge">{String(value)}</Heading>
            </Stack>
        </Box>
    );
}

function IssueRow({ entry }) {
    return (
        <Box xcss={issueCardStyle}>
            <Stack space="space.075">
                <Inline spread="space-between" alignBlock="center" space="space.100">
                    <Text>
                        <Link href={`/browse/${entry.issueKey}`}>
                            {entry.issueKey}
                        </Link>
                        {' \u2014 '}
                        {entry.summary}
                    </Text>
                    <Lozenge appearance={getLifecycleAppearance(entry.lifecycleStatus)}>
                        {entry.lifecycleStatus}
                    </Lozenge>
                </Inline>
                {entry.overdueReasons.length > 0 && (
                    <Inline space="space.050" shouldWrap>
                        {entry.overdueReasons.map((reason) => (
                            <Lozenge key={reason} appearance="removed" isBold>
                                {reason}
                            </Lozenge>
                        ))}
                    </Inline>
                )}
                <Text size="small" color="color.text.subtle">
                    Jira status: {entry.jiraStatus}
                </Text>
            </Stack>
        </Box>
    );
}

function EventRow({ event }) {
    return (
        <Box padding="space.100">
            <Stack space="space.050">
                <Text>
                    {event.event} — {event.issueKey}
                </Text>
                <Text>
                    {event.actor} · {new Date(event.timestamp).toLocaleString()}
                </Text>
            </Stack>
        </Box>
    );
}

function OperationalEventRow({ event }) {
    const needsAttention = [
        'operation-failed',
        'operation-partial',
        'operation-conflict',
        'operation-blocked',
    ].includes(event.eventType);

    return (
        <Box padding="space.150">
            <Stack space="space.050">
                <Text>
                    {event.operation} — {event.eventType}
                </Text>

                <Text>
                    Issue: {event.issueKey || 'Project-level event'}
                    {' · '}
                    Outcome: {event.outcome}
                </Text>

                <Text>
                    {event.actor || 'System'}
                    {' · '}
                    {new Date(event.timestamp).toLocaleString()}
                </Text>

                {event.details?.stage && (
                    <Text>
                        Stage: {event.details.stage}
                    </Text>
                )}

                {event.details?.errorCode && (
                    <Text>
                        Error code: {event.details.errorCode}
                    </Text>
                )}

                {event.details?.httpStatus && (
                    <Text>
                        HTTP status: {event.details.httpStatus}
                    </Text>
                )}

                {event.details?.reconciliationRequired && (
                    <Text>
                        Reconciliation required: Yes
                    </Text>
                )}

                {needsAttention && (
                    <SectionMessage appearance="warning">
                        <Text>
                            This operation requires attention.
                        </Text>
                    </SectionMessage>
                )}

                <Text>
                    Operation ID: {event.operationId}
                </Text>
            </Stack>
        </Box>
    );
}


const App = () => {
    const context = useProductContext();

    const projectKey =
        context?.extension?.project?.key;

    const [dashboard, setDashboard] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [lastRefreshed, setLastRefreshed] = useState(null);
    const [scanComplete, setScanComplete] = useState(true);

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
            // Existing lifecycle dashboard data.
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

    const attentionCount = useMemo(
        () => dashboard?.attentionItems?.length || 0,
        [dashboard]
    );

    if (!projectKey) {
        return (
            <Stack space="space.200">
                <Heading size="large">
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
            <Box>
                <Heading size="xlarge">
                    Handover Governance
                </Heading>
                <Text>
                    Project: {projectKey}
                </Text>
                <Text>
                    Read-only lifecycle and operational monitoring.
                    No handover records are changed by this dashboard.
                </Text>
            </Box>

            <Box>
                <Button
                    appearance="primary"
                    onClick={loadDashboard}
                    isDisabled={loading}
                >
                    Refresh dashboard
                </Button>

                {lastRefreshed && (
                    <Text>
                        Last refreshed: {new Date(lastRefreshed).toLocaleString()}
                    </Text>
                )}
            </Box>

            {loading && (
                <Box>
                    <Spinner size="large" />
                    <Text>
                        Reading project issues and handover properties…
                    </Text>
                </Box>
            )}

            {error && (
                <SectionMessage appearance="error">
                    <Text>{error}</Text>
                </SectionMessage>
            )}

            {!loading && dashboard && (
                <>
                    {!scanComplete && (
                        <SectionMessage appearance="warning">
                            <Text>
                                {getIncompleteScanMessage(metrics.issuesScanned)}
                            </Text>
                        </SectionMessage>
                    )}

                    <Heading size="large">
                        Lifecycle overview
                    </Heading>

                    <Box>
                        <Inline space="space.200" shouldWrap>
                            <Metric
                                label="Issues scanned"
                                value={metrics.issuesScanned}
                            />
                            <Metric
                                label="Handover records"
                                value={metrics.handoverRecords}
                            />
                            <Metric
                                label="Pending captures"
                                value={metrics.pendingCaptures}
                            />
                            <Metric
                                label="Awaiting independent review"
                                value={metrics.awaitingReview}
                            />
                            <Metric
                                label="Changes requested"
                                value={metrics.changesRequested}
                            />
                            <Metric
                                label="Revisions awaiting re-review"
                                value={metrics.revisionsAwaitingReview}
                            />
                            <Metric
                                label="Confluence sync pending"
                                value={metrics.synchronizationPending}
                            />
                            <Metric
                                label="Synchronized records"
                                value={metrics.synchronized}
                            />
                            <Metric
                                label="Overdue handovers"
                                value={metrics.overdue}
                            />
                            <Metric
                                label="Records with outstanding knowledge"
                                value={metrics.knowledgeGaps}
                            />
                        </Inline>
                    </Box>

                    <Heading size="large">
                        Items requiring attention ({attentionCount})
                    </Heading>

                    {dashboard.attentionItems.length === 0 ? (
                        <SectionMessage appearance="success">
                            <Text>
                                No handover lifecycle items currently meet
                                the dashboard's attention criteria.
                            </Text>
                        </SectionMessage>
                    ) : (
                        <Stack space="space.100">
                            {dashboard.attentionItems.map((entry) => (
                                <IssueRow
                                    key={entry.issueKey}
                                    entry={entry}
                                />
                            ))}
                        </Stack>
                    )}

                    <Heading size="large">
                        Recent lifecycle events
                    </Heading>

                    <Heading size="large">
                        Operational monitoring
                    </Heading>

                    <Text>
                        Durable operational events retrieved from Forge storage.
                        The event feed is eventually consistent.
                    </Text>

                    {operationalEventsRetrievedAt && (
                        <Text>
                            Events retrieved: {new Date(
                                operationalEventsRetrievedAt
                            ).toLocaleString()}
                        </Text>
                    )}

                    {operationalEventError && (
                        <SectionMessage appearance="warning">
                            <Text>
                                Operational event feed unavailable: {operationalEventError}
                                The lifecycle dashboard is still available.
                            </Text>
                        </SectionMessage>
                    )}

                    {!operationalEventError && (
                        <>
                            <Inline space="space.200" shouldWrap>
                                <Metric
                                    label="Failed operations in displayed events"
                                    value={operationalEventMetrics.failed}
                                />

                                <Metric
                                    label="Partial operations in displayed events"
                                    value={operationalEventMetrics.partial}
                                />

                                <Metric
                                    label="Version conflicts in displayed events"
                                    value={operationalEventMetrics.conflicts}
                                />

                                <Metric
                                    label="Blocked operations in displayed events"
                                    value={operationalEventMetrics.blocked}
                                />
                            </Inline>

                            {operationalEvents.length === 0 ? (
                                <Text>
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
                            )}

                            {operationalEventsHasMore && (
                                <Button
                                    appearance="subtle"
                                    isDisabled={operationalEventsLoadingMore}
                                    onClick={loadMoreOperationalEvents}
                                >
                                    {operationalEventsLoadingMore
                                        ? 'Loading more events…'
                                        : 'Load more operational events'}
                                </Button>
                            )}
                        </>
                    )}

                    {dashboard.recentEvents.length === 0 ? (
                        <Text>
                            No audit events were found in the scanned records.
                        </Text>
                    ) : (
                        <Stack space="space.100">
                            {dashboard.recentEvents.map((event, index) => (
                                <EventRow
                                    key={`${event.issueKey}-${event.timestamp}-${index}`}
                                    event={event}
                                />
                            ))}
                        </Stack>
                    )}

                    <SectionMessage appearance="info">
                        <Text>
                            Monitoring is read-only. Evidence verification,
                            independent review, expert revision, and Confluence
                            synchronization remain controlled by their existing
                            workflows. Dashboard aging thresholds are operational
                            indicators, not regulatory approval criteria.
                        </Text>
                    </SectionMessage>
                </>
            )}
        </Stack>
    );
};

ForgeReconciler.render(
    <React.StrictMode>
        <App />
    </React.StrictMode>
);
