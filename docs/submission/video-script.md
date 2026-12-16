# Demo video script
Target length 4:30, under the 5-minute limit. Record on the **production** install on the demo site (`<demo-site>.atlassian.net`), so no DEV tag shows. Use synthetic data only, no copyrighted music, and no third-party logos besides Atlassian's own product UI. Upload as **Public** on YouTube.
Cast: you (the expert, who owns the risk control) and a second project administrator (the reviewer) in another browser profile.
## How to use this script
- The **Time** column is the **edited** video. The interview, the review and the sync each wait on Rovo or a background job. Record the real wait and cut it, or speed it up, in editing.
- Speak the **Say** column while you do the **Screen** column. Text in "quotes" after the word **Read** appears on screen; read it as it is.
- The story in one line: *the expert's reasons are captured on the issue before they leave, and a second person checks them.*
- The five sections of every handover record, in order: **Decision rationale**, **Failure and risk**, **Mitigation**, **Verification evidence**, **Outstanding knowledge**.
## Before recording
1. **Turn on Tools** for the production install: Atlassian Administration → Apps → Sites → `<demo-site>` → Connected apps → Regulated Handoff Context → View app details → Tools. Reconnect `expert-handover` in your MCP client and query CLSD-6 once. If the client fails with "-32020 Protocol or method header mismatch", point it at the local bridge (`tools/cdm-mcp-bridge.mjs` in the Context Decay repo, with `CDM_MCP_ENDPOINT` set to this app's MCP endpoint), or cut the Kiro shot.
2. **Create a fresh issue for the live interview**, for example "Infusion pump occlusion alarm", with the labels `ISO` and `14971`. Its key is CLSD-N below. The labels are what choose the ISO 14971 interview profile.
3. **Prepare CLSD-6 for the review shots.** It must have a Confluence draft and be **Awaiting review**, not yet reviewed. If it was already reviewed, use another issue in that state and read its key wherever the script says CLSD-6. Rehearse the review once on a spare issue, so you know the wait.
4. **Make the sync preview show a difference.** Before the take, change one answer on CLSD-6 in Jira (for example add a sentence to Verification evidence) after the Confluence draft was written. Otherwise the preview says nothing changed.
5. **Second browser profile:** log in as the second project administrator.
6. **Know the five answers** (one or two sentences each; read them off this table while typing into Rovo):

| Section | Answer |
| --- | --- |
| Decision rationale | We alarm on pressure rise rate, not absolute pressure, because absolute thresholds miss occlusions at low flow. |
| Failure and risk | Hazard: delayed therapy from an undetected occlusion. Hazardous situation: low flow below 1 ml/h with a soft line. |
| Mitigation | The risk control is a rate-of-rise check every 2 seconds, with a secondary absolute limit as a backstop. |
| Verification evidence | Bench test report VT-118 covers flow rates from 0.5 to 50 ml/h. It has not been independently reviewed yet. |
| Outstanding knowledge | Auditors usually ask why the 2-second window was chosen. The derivation is in my notebook, not in the DHF. |

7. Close other tabs, set the browser zoom so the panel's two columns sit side by side, and turn off notifications.
8. **Not yet seen live in production:** the sync and the MCP query from an external client. Rehearse both. If either fails, cut that row and the matching sentence in the Devpost text.
## Shots
The **Screen** column starts with where to look, in bold: **Jira**, **Confluence**, **Bitbucket**, **Jira → Rovo chat** (the Rovo button in Jira's top bar; it opens beside the page you are on), **Kiro** (your MCP client, outside Atlassian) or **GitHub**. A second bold name in the same cell means you switch there during the shot.
| Time | Screen | Say |
| --- | --- | --- |
| 0:00–0:25 | **Title card**, then **Jira** (the new issue CLSD-N) | "In regulated work, the documents say what was decided, not why. When an engineer hands over a risk control, the reasons, the real evidence and the open questions usually leave with them. Regulated Handoff Context captures that knowledge on the Jira issue, before the handover." |
| 0:25–0:45 | **Jira** (issue CLSD-N): point at the labels `ISO` and `14971`, then open the **Expert Handover Context** panel and point at the status tag at the top | "This issue is a risk control for an infusion pump alarm. It carries the labels ISO and 14971. The panel on the issue shows where the handover stands. Nothing has been captured yet." |
| 0:45–1:05 | **Jira** (issue CLSD-N, the panel): point at the profile tag **ISO 14971**, then select **Edit profile** and cancel. Point at the four steps (Interview, Captured, Confluence draft, Reviewed) | "The labels chose the interview profile, ISO 14971. I can change it here. The four steps along the top are the life of a handover: interview, captured, Confluence draft, reviewed." |
| 1:05–1:20 | **Jira** (issue CLSD-N, the panel): select **Start handover interview**, then **Open Rovo Agent** | "I start the interview from the panel. Moving the issue to a Handover status does the same thing automatically." |
| 1:20–1:45 | **Jira → Rovo chat**: the agent asks the first question. Type the Decision rationale answer, then the Failure and risk answer (cut the waits) | "The agent asks five questions, worded for ISO 14971. The first is why the design is the way it is. The second is what can fail and what harm follows. I answer each in a sentence or two." |
| 1:45–2:15 | **Jira → Rovo chat**: type the Mitigation, Verification evidence and Outstanding knowledge answers (cut the waits). The agent reads the whole summary back. Confirm. | "Then the risk control, the evidence that it works, and the open question an auditor will ask. The agent reads everything back, and saves only when I say yes." |
| 2:15–2:30 | **Jira** (issue CLSD-N, the panel): the status tag and the progress now show Captured, 5 of 5 sections answered | "The panel now shows five of five sections answered and the record awaiting an independent review." |
| 2:30–2:55 | **Jira** (issue CLSD-6, the panel): point at the artifacts card's Confluence link and click it. **Confluence** (the draft page): point at the five sections, the regulation tag and the draft status | "Here is a handover that has gone further. The agent wrote it into Confluence as a draft, with the regulation tag. The app never publishes a page; the draft stays a draft." |
| 2:55–3:10 | **Jira → Rovo chat**, your own browser (the expert): ask "Review the expert handover for CLSD-6". Show the refusal | "Review has to come from someone else. I wrote this record, so when I try to review it, the app refuses." |
| 3:10–3:35 | **Jira → Rovo chat**, in the second browser profile (the reviewer): ask "Review the expert handover for CLSD-6" and approve it (cut the waits). Then **Jira** (issue CLSD-6, the panel): the status tag at Reviewed | "The second administrator can review it. The reviewer can approve, or request changes. If they ask for changes, the expert revises and earlier versions are kept. Here it is approved, and the record is marked Reviewed." |
| 3:35–3:55 | **Jira → Rovo chat**: ask "Preview the Confluence sync for CLSD-6". Read the preview of the differences. Then confirm. **Confluence** (the same draft page): the updated section | "I changed one answer in Jira after the draft was written. Syncing starts with a preview that shows what would change. Only when I confirm does the existing draft get updated, in place. No new page is created." |
| 3:55–4:15 | **Kiro**: ask "Use expert-handover to query the expert context for CLSD-6". Show the five sections returned | "The next owner does not have to be in Rovo. Through the Atlassian MCP server, any MCP client can ask what the previous owner said, with that user's own Jira permissions." |
| 4:15–4:30 | **Jira** (project sidebar → **Handover Governance**): point at the counts, the status chart and the items needing attention. Close on **Jira** (issue CLSD-6, the panel). | "The governance page shows every handover in the project and what needs attention. It records expert statements and reviews; it does not certify compliance. Thanks for watching." |
## After recording
- Check the video is under 5:00 and that no real names, emails or customer data appear.
- Check no DEV tag appears anywhere (the production install has none).
- Upload as Public, then paste the link into Devpost.
