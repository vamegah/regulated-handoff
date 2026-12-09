# Demo video script

Target length 4:30, under the 5-minute limit. Record on the **production** install on the demo site (`<demo-site>.atlassian.net`), so no DEV tag shows. Use synthetic data only, no copyrighted music, and no third-party logos besides Atlassian's own product UI. Upload as **Public** on YouTube.

## Before recording

1. Turn on **Tools** for the production install: Atlassian Administration → Apps → Sites → `<demo-site>` → Connected apps → Regulated Handoff Context → View app details → Tools. Reconnect `expert-handover` in your MCP client and query CLSD-6 once.
2. Create a fresh issue for the live interview, for example "Infusion pump occlusion alarm" with the labels `ISO` and `14971`. Keep CLSD-6 (reviewed, with a Confluence draft) for the later steps, so you do not have to wait on a second reviewer during the take.
3. Log in to a second browser profile as the second project administrator, for the review shot.
4. Close other tabs, set the browser zoom so the panel's two columns sit side by side, and turn off notifications.
5. Prepare short synthetic answers for the five questions (one or two sentences each) so the interview takes about a minute.

## Shots

| Time | Screen | Narration (say roughly this) |
| --- | --- | --- |
| 0:00–0:30 | Title card, then the new Jira issue | "In regulated work, the documents say what was decided, not why. When an engineer hands over a risk control, the reasons, the real evidence and the open questions usually leave with them. Regulated Handoff Context captures that knowledge on the Jira issue, before the handover." |
| 0:30–0:55 | Open **Expert Handover Context** on the issue. Point at the four steps, the ISO 14971 profile tag, the five sections and the right-hand cards. Open **Edit profile** briefly and cancel. | "The panel shows where the handover stands. The issue's ISO 14971 label picked the interview profile; anyone can change it here. The five sections are the same for every profile." |
| 0:55–1:10 | Select **Start handover interview**, then **Open Rovo Agent**. | "I start the interview from the panel. Moving the issue to a Handover status does the same thing automatically." |
| 1:10–2:10 | Rovo chat: the agent asks the ISO 14971 questions; answer each briefly; the agent reads the summary back; confirm. Return to the panel: Captured, 5/5. | "The Expert Handover agent asks about hazards, risk controls and verification records, because of the profile. It reads my answers back and saves only when I confirm. The panel now shows the record as captured, awaiting an independent review." |
| 2:10–2:40 | Switch to CLSD-6. Show the artifacts card's Confluence link, open the draft page, point at the five sections, the regulation tag and the draft status. | "Here is a handover that has gone further. The agent wrote it into Confluence as a draft with the regulation tags. The app never publishes a page; the draft stays a draft." |
| 2:40–3:20 | Second browser profile (reviewer): in Rovo ask "Review the expert handover for CLSD-6". Show that the expert's own review is refused (cut to the first profile trying it, if time allows). Show the panel at Reviewed. | "Review has to come from someone else: the expert cannot approve their own record. A reviewer can request changes, the expert revises, and earlier versions are kept." |
| 3:20–3:45 | Rovo: "Preview the Confluence sync for CLSD-6", then confirm. Show the same draft page updated. | "Changes in Jira reach Confluence through a preview, then an explicit confirmation. The existing draft is updated in place; no new page is created." |
| 3:45–4:15 | MCP client (Kiro or Claude Code): ask "Use expert-handover to query the expert context for CLSD-6". Show the five sections returned. | "The next owner does not have to be in Rovo. Through the Atlassian MCP server, any MCP client can ask what the previous owner said, with that user's own Jira permissions." |
| 4:15–4:30 | Project sidebar → **Handover Governance**: counts, status chart, items needing attention. Close on the panel. | "The governance page shows every handover in the project and what needs attention. It records expert statements and reviews; it does not certify compliance. Thanks for watching." |

## After recording

- Check the video is under 5:00 and that no real names, emails or customer data appear.
- Check no DEV tag appears anywhere (the production install has none).
- Upload as Public, then paste the link into Devpost.
