# Data handling

This page lists what the app stores, where, for how long, and how to export or delete it. It describes the app as built. The deploying organization decides the data owner, the retention period and the incident process. The app does not choose them.

## What is stored

| Data | Where | Contents | Size limits in the code |
| --- | --- | --- | --- |
| Handover record | Jira issue property `regulated-handoff-context.record.v1` on each issue | The five expert sections, author and reviewer account IDs, timestamps, review decision and comments, evidence assessments, up to 10 revision snapshots, a link to the Confluence draft, and an audit list | 4,000 characters per section, 12,000 for all five, 28,000 bytes per record, last 50 audit entries |
| Interview request | Jira issue property `regulated-handoff-context.capture.v1` | Status, who started it, when, and how (status change or panel button). No answers | One per issue |
| Confluence draft | A draft page in the space the user chooses | A copy of the five sections, the regulation tags and a notice that the page is unapproved | Created and updated as a draft only. The app never publishes it |
| Operational events | Forge key-value storage, keys starting `handover-ops#<project>#` | Operation name, outcome, actor account ID, timestamp, record version, and an allowlist of technical fields such as an error code or HTTP status. No answers, evidence text, credentials, or request and response bodies | Expire 365 days after they are written |
| Mutation locks | Forge key-value storage | Issue key, actor and start time | Expire after 10 minutes |
| Logs | Forge logs (`forge logs`) | Operation names, issue keys, profile IDs, error messages, and the text of Jira and Confluence error responses on some failures. The app does not log answers or label text | Forge's log retention |

Account IDs are personal data. They appear in the record, the interview request, the events and the logs.

## Where the data lives

- Jira issue properties belong to the Jira issue. Anyone who can view the issue can read them through the Jira REST API, whether or not they use the app.
- Confluence drafts follow the space's permissions.
- Forge key-value storage is Forge hosted storage, held by Atlassian for this installation. See [Forge storage](https://developer.atlassian.com/platform/forge/storage-reference/).

## Retention

The app deletes only two things automatically: mutation locks after 10 minutes, and operational events 365 days after each is written. It deletes no Jira or Confluence data.

- **Jira properties and Confluence drafts** stay until someone deletes them or deletes the issue or page. They are product data, not Forge storage, so Forge's uninstall rules do not cover them. Do not assume that uninstalling the app removes them.
- **Operational events** expire 365 days after they are written (Forge's maximum is one year). Forge removes expired data up to 48 hours late, so the **Handover Governance** page also hides events older than 365 days. Events written before version 3.8.0 of the app have no expiry and stay until the app is uninstalled; the page hides them once they are over 365 days old, but they are still stored. After the app is uninstalled, Forge soft-deletes hosted storage and keeps it for the retention period in Atlassian's data policy. A reinstall does not restore it automatically; a recovery request must be raised within 21 days of uninstalling. See [Data recovery for apps with hosted storage](https://developer.atlassian.com/platform/forge/storage-reference/#data-recovery).

The deploying organization must set its own retention period and delete records when it ends.

## Export

- **Handover record:** `GET /rest/api/3/issue/{issueKey}/properties/regulated-handoff-context.record.v1`, or the `query-expert-context` action in Rovo.
- **Confluence draft:** Confluence's own page export.
- **Operational events:** shown on the project's **Handover Governance** page, 25 at a time. There is no bulk export yet.

## Deletion

- **Handover record or interview request:** `DELETE /rest/api/3/issue/{issueKey}/properties/{propertyKey}`, run as a user with edit rights on the issue. Deleting the issue also deletes its properties.
- **Confluence draft:** delete the page in Confluence.
- **Operational events:** they expire 365 days after they are written. There is no function to delete one sooner, so an account ID in an event cannot be erased on request before then. Events written before version 3.8.0 have no expiry; uninstalling removes them as described in Retention.

## Incident response

Use this order if handover data is exposed, altered or lost:

1. Find the affected issues and the operations from the **Handover Governance** page and `forge logs`. Events are eventually consistent, so a missing event does not prove nothing happened.
2. Compare the Jira record with the Confluence draft. The Jira record is the source of truth.
3. For an incomplete sync, follow the recovery procedure in the README. Never create a replacement page to work around a conflict.
4. Record the issue keys, record versions, times and actions taken. Do not copy expert answers into tickets or chat.
5. If the cause is in the app, fix it, deploy, and check one affected record and its draft.

## Not covered

- Encryption, residency and backups follow Atlassian's platform settings for Jira, Confluence and Forge. The app adds no storage of its own outside them and declares no external egress.
- This page does not make the app a compliance or records-management system.
