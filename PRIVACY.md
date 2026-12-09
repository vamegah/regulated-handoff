# Privacy policy

Last updated: 2026-12-09

This policy covers the Forge app **Regulated Handoff Context** ("the app"), published by Victor Amega, an individual developer ("I"). It explains what the app does with data when it is installed on an Atlassian Cloud site.

## Summary

The app runs entirely on Atlassian's Forge platform. It stores its data in your own Jira issues, your own Confluence space, and Forge storage that Atlassian hosts for your installation. It sends no data to any server outside Atlassian, and I cannot see or access your data.

## What the app processes

When someone on your site uses the app, it reads and writes:

- **Handover records** on Jira issues: the five expert answers, the Atlassian account IDs of the expert and reviewer, timestamps, review decisions and comments, revision history and a link to a Confluence draft. They are stored as Jira issue properties.
- **Interview requests and interview profile choices** on Jira issues: who started a request or chose a profile, and when. No answers.
- **Confluence drafts** in the space a user picks: a copy of the five answers and the regulation tags. The app creates and updates drafts only and never publishes them.
- **Operational events** in Forge storage: the operation, its outcome, the account ID of the person who ran it, a timestamp and technical fields such as an HTTP status. No answers or evidence text.
- **Issue type and labels**, read to choose the interview questions. They are not stored by the app.

Atlassian account IDs are personal data. The app does not collect names, email addresses or any other profile data. The panel shows a person's name by passing their account ID to Atlassian's own user component.

The Rovo agent's conversations are handled by Atlassian Rovo under Atlassian's terms. The app receives only the values the agent passes to its actions.

## Where the data is stored

- Jira issue properties and Confluence pages are part of your Jira and Confluence sites and follow their permissions. Anyone who can view an issue can read its properties.
- Forge storage is hosted by Atlassian for your installation. See [Forge storage](https://developer.atlassian.com/platform/forge/storage-reference/).
- Data residency, encryption and backups follow your Atlassian Cloud settings. The app declares no external network access ("egress").
- Forge logs, which Atlassian keeps for a limited time, contain operation names, issue keys and error messages. They do not contain the expert answers. As the developer I can read these logs for troubleshooting.

## How long it is kept

- Operational events expire 365 days after they are written.
- Short-lived locks expire after 10 minutes.
- Jira issue properties and Confluence drafts stay until someone deletes them or the issue or page. Uninstalling the app does not remove them.
- After the app is uninstalled, Atlassian deletes its Forge storage under Atlassian's data retention policy.

Full details, including how to export and delete each item, are in [docs/data-handling.md](docs/data-handling.md).

## Sharing

I do not sell, rent or share your data. The app does not use analytics, advertising or tracking. Data moves only between your Jira site, your Confluence site and the Forge platform, all operated by Atlassian.

## Your rights and deletion

Your Atlassian site administrators control the data. They can export or delete handover records and drafts with Jira and Confluence's own tools, as described in [docs/data-handling.md](docs/data-handling.md). Because I have no access to your site's data, requests to access or erase personal data should go to your site administrator. One limit applies: an account ID in an operational event cannot be removed before it expires after 365 days, except by uninstalling the app.

## Changes

I will update this page when the app's data handling changes and change the date at the top.

## Contact

Questions about this policy: open an issue at https://github.com/vamegah/regulated-handoff/issues.
