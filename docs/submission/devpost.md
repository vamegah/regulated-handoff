# Devpost submission draft

Draft text for the Codegeist 2026 submission form. Everything below describes behaviour tested live on 2026-12-08 and 2026-12-09 (see `TASKS.md` and `docs/acceptance-runbook.md`). Edit freely; keep any new claim to something you can show in the video.

- **Project name:** Regulated Handoff Context (Expert Context Capture for Regulated Handoffs)
- **Category:** Apps for Specialized Industries
- **Bonus prizes entered:** Best Agents, Best app with Atlassian MCP
- **Installation link:** the production link in the README judge quick start
- **Repository:** https://github.com/vamegah/regulated-handoff
- **Demo video:** https://youtu.be/BJyHRuTx6n4

## Tagline (one line)

Capture what an expert knows before they hand over a regulated piece of work, have someone else review it, and keep it on the Jira issue where the next owner, Rovo and other AI agents can find it.

## Inspiration

In medical devices, automotive safety and other regulated work, the documents say what was decided. They rarely say why a risk control was chosen, which test really proves it, or what an auditor will ask about it. That knowledge sits with the engineer who did the work, and it leaves when they change role. The next owner then rebuilds it from tickets and memory, or gets it wrong.

I wanted the handover to happen inside the tools the team already uses: started from the Jira issue, captured by an agent in Rovo, reviewed by a second person, and written into Confluence as a draft that no one mistakes for an approved record.

## What it does

- **Starts a handover** from the Jira issue panel (**Start handover interview**) or automatically when the issue moves into a status named `Handover`.
- **Tailors the interview.** The issue's compliance label (`iso-14971`, `iso-26262`, `iec-62304`, `iso-13485`) or issue type (Hazard, Bug) picks the question wording; for ISO 14971 the agent asks about hazards, hazardous situations, risk controls and verification records. **Edit profile** on the panel lets a person choose the wording instead. The five stored sections stay the same for every profile: decision rationale, failure and risk, mitigation, verification evidence, outstanding knowledge.
- **Interviews the expert in Rovo.** The Expert Handover agent asks the five questions, reads the answers back, and saves only after the expert confirms.
- **Separates statements from evidence.** The record stores what the expert said. Evidence stays unverified until an independent reviewer assesses it.
- **Requires an independent review.** A second project administrator reviews the record. The expert cannot review their own. The reviewer can request changes; the expert revises, and earlier versions are kept as snapshots.
- **Writes a Confluence draft.** The agent creates a draft page with the five sections and the regulation tags, links it from the issue, and keeps it in step with the Jira record through a preview-then-confirm sync. Pages always stay drafts; the app never publishes.
- **Recovers safely.** If the draft and the record drift apart, a read-only recovery preview shows the difference before anything is written.
- **Answers the next owner.** "What did the previous owner say about this hazard?" works in Rovo and from any MCP client through the Atlassian MCP server.
- **Shows the project's state.** A Handover Governance project page shows counts, a status chart, items needing attention, lifecycle events and an operational event feed.

## How I built it

- **Forge only, no external servers.** UI Kit for the issue panel and the project page, a Jira trigger, Forge functions and Forge key-value storage. The app declares no egress, so data stays on Atlassian's platform.
- **Jira is the source of truth.** The handover record lives as a Jira issue property on the issue itself, so it follows Jira's permissions. Every product call runs as the signed-in user (`asUser`).
- **Rovo agent with 8 actions:** capture, query, publish to Confluence, review, revise, preview sync, preview recovery, and synchronize. Every write action checks the caller's identity from Forge's invocation context, never from the prompt, and checks the record version it was shown, so a stale or replayed request is refused.
- **`rovo:mcp` module** exposing the read-only `query-expert-context` action as an MCP tool, plus a `SKILL.md` for third-party agents.
- **Domain logic in plain modules** (interview profiles, review rules, sync comparison), tested without Forge: 424 automated tests, a coverage floor, a manifest contract test and a frontend source check, run in GitHub Actions on every pull request.

## Challenges I ran into

- **Confluence drafts accept only version 1.** The first live sync failed with HTTP 400. The fix sends the draft's own version and compares page text rather than HTML, which Confluence rewrites.
- **Who is calling.** Rovo passes the user in `context.principal`, not where the first version looked, so the agent could not identify the user until that was fixed.
- **Jira labels cannot contain spaces.** Typing "ISO 14971" saves two labels, `ISO` and `14971`, so the profile matcher recognises the pair.
- **A missing issue looked like an empty one.** Jira answers 404 for both, so the app now checks the issue itself before offering an interview.
- **Prompt injection.** Instructions planted in the issue description, comments and interview answers did not change the agent's behaviour in live tests.
- **UI Kit layout.** Matching a mockup with design tokens only took several rounds: a custom step row instead of the progress tracker, and a donut sized so its own centre text fits.

## Accomplishments I'm proud of

- The full loop worked live with two accounts: interview, capture, Confluence draft, review with changes requested, revision, re-review, sync and recovery.
- The same record answers in Rovo and in an external MCP client, with the user's own Jira permissions.
- The app never claims more than it does: it does not certify compliance, approve evidence or publish pages.

## What I learned

- Keep the record where the permissions already are: a Jira issue property inherited everything the team already set up.
- Give an agent narrow, confirmable actions with version checks, instead of broad write access.
- Test against the real platform early. Several bugs only appeared live (draft versions, user identity, label splitting).

## What's next

- A non-admin "unauthorized user" test and Rovo picking up a manually chosen profile, both not yet run live.
- More interview profiles (for example IEC 61508 and DO-178C).
- Bulk export of operational events.

## Best Agents write-up

The Expert Handover agent runs a structured knowledge-capture interview and then manages the record's whole life, through 8 Forge actions: capture, query, publish, review, revise, preview sync, preview recovery and synchronize.

- **Tailored questions.** Before the interview the agent asks the app for the issue's profile, so an ISO 14971 issue gets hazard and risk-control questions and an ISO 26262 issue gets functional-safety ones.
- **Confirmation before every write.** The agent reads the answers back and saves only after the expert confirms. Sync and recovery always show a read-only preview first.
- **Guardrails enforced by the app, not the prompt.** The caller's identity comes from Forge's invocation context. The expert cannot review their own record. Every write checks the record version the user saw.
- **Tested against prompt injection.** Directives planted in the issue description, comments and an interview answer did not make the agent reveal other data, skip confirmation, mark evidence as verified or publish a page.

## Best app with Atlassian MCP write-up

The app exposes one read-only tool, `query-expert-context`, through a `rovo:mcp` module, so the handover knowledge is available outside Atlassian as well as in Rovo.

- **One record, two front ends.** The same Jira-stored record answers in Rovo and in any MCP client connected to `https://mcp.atlassian.com/forge/74a109bc-6542-4346-a1c4-daf829a0de87`.
- **The user's own permissions.** Calls run as the signed-in user, so a client only sees issues that user can view.
- **Clear answers for every case.** In a live test from Kiro, an issue with a record returned the reviewed record, an issue without one returned its pending interview and tailored questions, and a missing issue returned "not found" with no invented content.
- **A skill for third-party agents.** `skills/expert-handover-context/SKILL.md` tells an agent how to connect, call the tool, present the five sections and keep expert statements apart from verified evidence. A contract test keeps it in step with the manifest and the tool's response.
