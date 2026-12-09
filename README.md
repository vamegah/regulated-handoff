# Regulated Handoff Context for Jira and Confluence

A Forge app that captures expert handover knowledge against Jira issues, supports independent human review and controlled revision, creates Confluence draft pages, and provides lifecycle and operational monitoring.

**Safety boundary:** this app records expert statements and review activity. It does not certify regulatory compliance, approve evidence, publish Confluence pages, or make safety decisions. Confluence pages created or synchronized by the app remain drafts.

## Judge quick start

> Status: every step below was run live on a Forge demo site with Rovo, Jira Service Management and Confluence (2026-12-08 and 2026-12-09), and production version 2.1.0 was installed from the link below. Not yet tested live: an unauthorized (non-admin) user, and Rovo picking up a profile chosen with **Edit profile**. Details: `TASKS.md` and `docs/acceptance-runbook.md`.

**Installation link:** [Install Regulated Handoff Context](https://developer.atlassian.com/console/install/74a109bc-6542-4346-a1c4-daf829a0de87?signature=AYABeKHncdYY0RXiKIhG32kI8qcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB8xjoJ3OS1%2FL3xKhQiDJtMAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOlNbfaTqs7fTn5UngIBEIA7FMhWL9NjeCuAwWX0RS79ozCIRe9Kh2uMl9CKO7d6EYZVHauwwuz7fHPzjItbIHJD2gVpwZH5szI3hN0AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHSoFzRT2lXu8gksx1fGz4CAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMyCnwGEeyz2RVyfO9AgEQgDtf92k4SYPDFNeVKlzvr3qx6WuLR%2BPRlXpyqOsr8PnEr7jKLvPjmrrRX7HLrOFLo0KG0Znb%2F9vGshNFHwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZYdX44icBuGCwtW%2Bb7%2FD9QAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyPWi66TyD8QMdfp4UCARCAOznLikRzBe5jbnHBpNW2%2B8WZDQUfzfl2uiYOgarF9G4yoLOL%2Bf2VKFjaYrIrN4JaunQ5mDwz85zo7O8bAgAAAAAMAAAQAAAAAAAAAAAAAAAAAA3ItGfmEgvJsnkqugaa6BH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL8lhJbMXMIOboPrI%2F0vf24NFfrwk5JXAesHwxnjSqlwAHfemTHGN6Juqd1GSjzulfrOJtagxa0IKt%2F8YW%2Bv%2Fx5I5c%3D&product=jira&product=confluence)

The link installs the production version on Jira and on Confluence. Install it on both, on the same site: the Confluence install is needed for the draft pages.

**What you need:**

- **Rovo enabled on the site.** The app's agent runs in Rovo. Free Atlassian sites do not include Rovo (Atlassian lists it for Standard, Premium and Enterprise). A Forge demo site (`forge site provision`) includes it, and that is what the tests used.
- Jira and Confluence on the **same site**, and site-admin rights to install the app on both.
- A **second project administrator** to try a review (the expert cannot review their own record).
- An **organization admin** only for the optional MCP step.
- No custom Jira workflow status. Any project type works; the tests used Jira Service Management.

**Try it in about five minutes:**

1. **Install** from the link for both Jira and Confluence on the same site, and approve the permissions.
2. **Create an issue** with a label such as `iso-14971` (medical device risk), `iso-26262` (automotive functional safety), `iec-62304` or `iso-13485`. An issue type of Hazard or Bug also changes the wording. Without a label the app uses standard questions.
3. **Open the panel.** On the issue, select **Expert Handover Context** in the row under the title (or under **���**). The panel shows the four steps (Interview, Captured, Confluence draft, Reviewed), the interview profile, the five sections and, on the right, progress, the agent, artifacts and activity. **Edit profile** changes which question wording the agent uses on this issue.
4. **Start the interview.** Select **Start handover interview** (moving the issue into a status named `Handover` does the same), then **Open Rovo Agent**. Answer the agent's five questions and confirm the summary. *Expected:* the panel shows the record as captured, 5/5, awaiting review.
5. **Create the Confluence draft.** Ask the agent to create it, give a numeric Confluence space ID, and confirm the regulation tags. *Expected:* the artifacts card links the page, and the page stays a draft.
6. **Review.** As the second project administrator, ask the agent to review the handover. Request changes, revise as the expert, then accept. *Expected:* the expert's own review is refused; the panel ends at Reviewed.
7. **Synchronize.** Ask the agent to preview the Confluence sync, then confirm it. *Expected:* the existing draft is updated in place, and no new page is created.
8. **Monitor.** Open **Handover Governance** in the project sidebar. *Expected:* counts, status chart, items needing attention, lifecycle events and operational events.

Use synthetic data only. The app records expert statements; it does not certify compliance or approve evidence.

**Known limits:**

- A Confluence edit made between the sync preview and the sync is replaced by the Jira record; Jira is the source of truth.
- The panel's progress chart is UI Kit's donut, which prints its own "Total value" in the centre; the completed count is under it.
- Operational events expire after 365 days and start empty on a new installation.

**Supported compliance labels:** `iso-14971`, `iso-26262`, `iec-62304`, `iso-13485`. Case, hyphens and edition suffixes are ignored (`ISO14971:2019` works). Jira labels cannot contain spaces, so typing `ISO 14971` saves two labels, `ISO` and `14971`; the app recognizes that pair too.

The tailored questions apply only before a handover record exists. Once an issue has a record, use the revision workflow to change it; a new interview on that issue uses the record, not the profile.

**Not supported:** reacting to a user being removed from a Jira project role. Jira does not send an event for that change, so the handover is started by the button or the `Handover` status.

## Use the handover record from your own AI agent (MCP)

The app's `rovo:mcp` module exposes one read-only tool, `query-expert-context`, through the Atlassian MCP server. Any MCP-capable client (for example Claude Code, Claude Desktop or VS Code) can call it with the signed-in user's Jira permissions.

- **Endpoint:** `https://mcp.atlassian.com/forge/74a109bc-6542-4346-a1c4-daf829a0de87`
- **Before it works:** an organization admin must turn the tool on in Atlassian Administration (**Apps → Sites → your site → Connected apps → Regulated Handoff Context → View app details → Tools selection**). External MCP access is an Atlassian Preview feature and is off by default. The setting belongs to the installation, so turn it on again after a reinstall. Tested 2026-12-08 from Kiro: an issue with a record, an issue without one, and a missing issue each returned the expected answer.
- **If the client lists no tools** ("not allowed to expose its tools") on a site where the app is installed on both Jira and Confluence: Atlassian has acknowledged a Preview bug. Disconnect Confluence for the app, turn **Tools** off and on, then reconnect Confluence ([community thread](https://community.developer.atlassian.com/t/rovo-mcp-external-endpoint-returns-not-allowed-to-expose-its-tools-when-enable-tools-is-turned-on-while-the-app-is-connected-to-jira-confluence/103670)).
- **If calls fail with "terminated" or "Connection closed":** antivirus that scans encrypted traffic (for example Norton Web/Mail Shield) can break the MCP responses. Exclude Atlassian or your MCP client from that scanning. Kiro and other clients that cannot connect directly can use `npx -y mcp-remote <endpoint>` as a local bridge.
- **Skill for third-party agents:** [`skills/expert-handover-context/SKILL.md`](skills/expert-handover-context/SKILL.md) tells an agent how to set up the server, call the tool, present the five sections, and keep expert statements separate from verified evidence. Copy the folder into your agent's skills directory. It is MIT licensed with the rest of the repository.

## Implemented capabilities

- Jira issue panel for draft capture, handover record visibility, the matched interview profile, and a manual **Start handover interview** button.
- Rovo expert interview and structured capture with explicit confirmation.
- Interview questions tailored by issue type and compliance label (ISO 14971, ISO 26262, IEC 62304, ISO 13485), with the same five stored sections for every profile.
- Suggested regulation tags for the Confluence draft taken from the issue's compliance labels and confirmed by the user.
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
- `src/domain/interview-profiles.js` — interview questions by compliance label and issue type.
- `src/domain/capture-request.js` and `src/services/capture-requests.js` — the pending interview request, shared by the trigger and the panel button.
- `src/services/issue-classification.js` — reads only the issue type and labels.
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
npm run test:coverage
npm run test:isolated
npm run verify
npm run lint
forge lint
```

`npm test` runs all tests in one process (a few seconds) without requiring a live Atlassian site. `npm run test:coverage` does the same and fails below the coverage floor. `npm run test:isolated` runs one process per test file and is slower. CI runs all three.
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
- A handover cannot be started by removing a user from a Jira project role, because Jira sends no event for it. Use the panel button or the `Handover` status.
- If the panel button and the Jira trigger fire at the same moment, both can write the pending request. Both write the same empty request, so no data is lost.
- Interview profiles cover four standards and two issue-type groups. Other standards use the standard questions, and the user can still pass any regulation tag when creating the Confluence draft.
- Operational events store bounded metadata only; do not add expert answers, evidence contents, credentials, or full API request/response bodies to the journal.
- Operational events expire 365 days after they are written. Jira handover records and Confluence drafts are never deleted by the app; their retention must be set by the deploying organization. See [data handling](docs/data-handling.md) for what is stored, where, and how to export or delete it.

## Support and troubleshooting

Use Forge logs for deployed runtime errors:

```powershell
forge logs --environment development --since 2h
```

Use `forge logs --help` if your installed CLI uses different option names. Preserve the complete error output when escalating an issue. Never include access tokens, secrets, or private expert content in diagnostic reports.
