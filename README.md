# Regulated Handoff Context for Jira and Confluence

A Forge app that captures expert handover knowledge against Jira issues, supports independent human review and controlled revision, creates Confluence draft pages, and provides lifecycle and operational monitoring.

**Safety boundary:** this app records expert statements and review activity. It does not certify regulatory compliance, approve evidence, publish Confluence pages, or make safety decisions. Confluence pages created or synchronized by the app remain drafts.

## Implemented capabilities

- Jira issue panel for draft capture and handover record visibility.
- Rovo expert interview and structured capture with explicit confirmation.
- Jira status-transition trigger that creates a pending capture request.
- Controlled promotion from a draft to an expert handover record.
- Independent human review with evidence assessments.
- Authorized expert/administrator revision with preserved snapshots.
- Confluence draft creation and version-controlled synchronization.
- Read-only synchronization and recovery previews.
- Explicitly confirmed synchronization recovery using the existing authorization, version checks, and shared mutation lock.
- Append-only operational event journal with project-scoped access checks and paginated dashboard retrieval.
- Read-only Jira project governance dashboard.

## Architecture

- `manifest.yml` — Forge modules, Rovo actions, functions, resources, and scopes.
- `src/index.js` — handover business logic and tracked operations.
- `src/resolvers/index.js` — project-authorized operational event resolver.
- `src/frontend/index.jsx` — Jira issue panel.
- `src/frontend/governance.jsx` — Jira project governance dashboard.
- `src/services/confluence.js` — Confluence draft API operations and rendering.
- `src/services/operational-events.js` — append-only operational journal.
- `src/triggers/issue-updated.js` — Jira Handover transition detection.
- `resources/agent/prompts/expert-handover-agent.txt` — Rovo interview, review, revision, publishing, synchronization, and recovery rules.

## Requirements

- Atlassian Forge CLI authenticated as an administrator/developer for the target site.
- Node.js 24 for parity with the configured Forge runtime.
- npm.
- Jira project permissions appropriate to the action being performed.
- Confluence access and destination space permissions for users creating or synchronizing drafts.

Install dependencies from the project root:

```powershell
npm ci
```

The repository `.npmrc` enables npm's legacy peer resolution because the locked dependency graph includes an Atlaskit package that declares a React 16 peer while Forge UI Kit uses React 18. It preserves the lockfile and does not change dependency versions.

## Local verification

Run the project static verification and lint checks:

```powershell
npm test
npm run verify
npm run lint
forge lint
```

`npm test` runs the isolated domain and service tests without requiring a live Atlassian site.
`npm run verify` checks source syntax, manifest resource paths, Forge function exports, Rovo action wiring, and key recovery/pagination safeguards. It is a static project check, not a substitute for Forge validation or live Atlassian integration tests.

The controlled tenant test procedure, synthetic issue/evidence fixtures, expected outcomes, and result log are in [the acceptance runbook](docs/acceptance-runbook.md). The pass is not complete until it has been run on a dedicated non-production Atlassian site.

## Development deployment

Run all Forge commands from the project root:

```powershell
forge deploy --non-interactive --e development
```

For a new installation:

```powershell
forge install --non-interactive --site <your-site>.atlassian.net --product jira --environment development
```

For an existing installation that needs a permission/scope upgrade:

```powershell
forge install --non-interactive --upgrade --site <your-site>.atlassian.net --product jira --environment development
```

Deploy first, then upgrade the installation if scopes or permissions changed. The current implementation does not add new product scopes for the recovery preview or event pagination.

## Operational recovery procedure

1. Run `preview-handover-recovery` for the affected Jira issue.
2. Inspect the current Jira record version, linked Confluence page ID/status/version, content differences, and recent synchronization events.
3. Treat the event journal as eventually consistent telemetry, not authoritative product state. Inspect the live Jira record and Confluence draft.
4. If recovery is necessary, explain the proposed update and obtain explicit human confirmation.
5. Invoke `synchronize-handover-to-confluence` using the exact versions from the latest preview.
6. The synchronization action enforces original-expert/project-administrator authorization, the shared mutation lock, version checks, and draft-only updates.
7. If the page is no longer a draft, stop. Do not create a replacement page to bypass the conflict.
8. Confirm both Confluence content and Jira synchronization metadata before reporting recovery as complete.

The recovery preview does not mutate data. The existing synchronization action is the only recovery mutation path.

## Production release checklist

Do not deploy to production until the release owner has completed and recorded the following:

- [ ] Review the final manifest and run `forge lint`.
- [ ] Run `npm ci`, `npm test`, `npm run verify`, and `npm run lint` in the release environment.
- [ ] Run the complete Jira/Confluence/Rovo regression suite on a non-production site.
- [ ] Verify each production user group has only the intended Jira and Confluence permissions.
- [ ] Verify the target Confluence space and draft creation/update permissions.
- [ ] Confirm the production environment and site URL before deploying.
- [ ] Review app scopes and data handling with the Atlassian administrator.
- [ ] Define the organization's retention, export, and incident-response requirements for operational events and handover records. The app intentionally does not auto-delete these records.
- [ ] Record a rollback/redeployment plan and the previous known-good app version.
- [ ] Run production smoke tests after deployment, including one read-only recovery preview and one approved test synchronization against a designated test issue/page.

Production deployment is intentionally not automated by this repository's verification scripts.

## Release and rollback procedure

Keep the exact source revision and Forge app version for every release candidate. Promote the same validated revision from development to staging and then production; record the environment, app version, source revision, manifest scope review, and approver in the release record.

For a code regression that does not change the app's major version, revert to the last known-good source revision, validate it in development and staging, then deploy it as a new version to the affected environment. Forge applies a new minor version to installations on that same major version. Confirm existing Jira properties and linked Confluence drafts still load after redeployment. See [Forge app version behavior](https://developer.atlassian.com/platform/forge/versions/) and [environment guidance](https://developer.atlassian.com/platform/forge/environments-and-versions/).

If the regression is associated with a scope or other major-version change, stop and involve the site administrator before changing the installation. Do not assume that deploying old source reverses an approved permission change, and do not uninstall or downgrade a customer installation as an ad hoc rollback. Forge's documented previous-major install process requires uninstalling the current installation first; use that only with an administrator-approved data and recovery plan. Prefer a reviewed forward fix when the impact of a downgrade is unknown. See [Forge version upgrade guidance](https://developer.atlassian.com/platform/forge/versions/) and the [deploy command approval behavior](https://developer.atlassian.com/platform/forge/cli-reference/deploy/).

After any rollback or forward fix, run the local gates, complete the relevant non-production acceptance checks, and verify one existing Jira record plus its linked Confluence draft before promoting further. Never use `--no-verify` to bypass Forge validation or approval checks.

## Important implementation limitations

- Forge KVS event queries are eventually consistent. A missing event in the dashboard does not prove that an operation did not occur.
- Jira issue properties, Confluence pages, and Forge KVS do not share a distributed transaction. Partial completion is surfaced and must be reconciled.
- KVS mutation locks have a finite TTL. An uncertain operation can retain a lock until expiry; do not bypass it.
- The dashboard scans a bounded set of Jira issues and reports when its lifecycle scan is incomplete.
- Operational events store bounded metadata only; do not add expert answers, evidence contents, credentials, or full API request/response bodies to the journal.
- No automatic retention deletion is configured. Retention duration must be set by the deploying organization.

## Support and troubleshooting

Use Forge logs for deployed runtime errors:

```powershell
forge logs --environment development --since 2h
```

Use `forge logs --help` if your installed CLI uses different option names. Preserve the complete error output when escalating an issue. Never include access tokens, secrets, or private expert content in diagnostic reports.
