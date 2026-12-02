# Wishes round 3 — 2026-12-02

Source: one.eigenenterprise.app (`eigen` MCP, `contribute.list status:all`), read 2026-12-02 on origin/main `2aaf9bad` (v0.5.54). 145 proposals: 131 shipped, 6 declined, **8 requested** (all posted 2026-12-02). os.cerberusblue.com was not read this round (no MCP access from this machine).

Owner: "Take the latest batch of contributions, make a plan, use subagents on low, and make sensible decisions. I'll be away." Standing rule (2026-12-02): every contribution round ends with a `v*` release.

## Workstreams (one low-effort subagent each, own worktree `../ee-<branch>` off `wishes-2026-12-02`)

| Branch | Wishes | Migration |
|---|---|---|
| `wish-chat-runs` | 7cab338c (switching chats cancels the run — it keeps working in the background and shows as working), d7d763fb (a chat's context is lost after navigating away and is not reloaded) | 0217 if needed |
| `wish-chat-compaction` | e4b3ffab (compaction for long chats), 7cab338c part 2 (sessions are named after what they contain) | 0218 if needed |
| `wish-call-recap` | 8dc2591e (video call summaries vanished — bring them back) | 0219 if needed |
| `wish-drive-viewers` | dd630b61 (PDF view does not scroll), c55abde6 (slide preview not scrollable on mobile; clicking a slide in the sidebar does not update the preview on desktop) | — |
| `wish-share-polish` | 80e2808a (share a Drive file as a link in a chat message), 32b03bf4 (Co-Workers leaves the Company settings menu; it already is in the main menu) | 0220 if needed |

Migration numbers are set in advance so the parallel branches merge without journal collisions; unused numbers are closed up at merge.

## Decisions taken without the owner (may veto)

1. **Background runs (7cab338c):** a chat turn belongs to the server, not the open page. Leaving a chat never cancels it; only the explicit Stop does. The sidebar/history marks a chat whose turn is still running.
2. **Session names (7cab338c):** the name is new text, so the LLM writes it (through the gateway, cost attached): once after the first exchange, and again after each compaction. No heuristic decides that "the topic moved on". A name the person set by hand is never overwritten.
3. **Compaction (e4b3ffab):** automatic when the conversation nears the model's context budget, plus a "Compact" action (registry tool + button). Older turns are replaced by an LLM summary for the model's context only; the full transcript stays visible and stored. Announced as a behaviour change.
4. **Call summaries (8dc2591e):** restore the summaries that existed (find the regression first; the v0.5.54 round made Recap depend on `chat-gateway` being registered — suspected cause). Fix the root cause, no bypass.
5. **Share a file (80e2808a):** "share as link" posts a message with an in-app link to the Drive file; people who can't open the file see that, and the sharer is offered to share it with the conversation's members (existing Drive sharing). Registry tool first.
6. **Co-Workers (32b03bf4):** the Company settings entry goes; the main-menu entry stays the one place. Announced (no silent removals); links that pointed at the old entry redirect.

## Gate and release

Merge all branches into `wishes-2026-12-02`, `npm run check`, unit + component tests, upgrade rehearsal + e2e (`COMPOSE_PROJECT_NAME=eigenenterprise`), fast-forward `main`, `npm run push -- origin main`, cut the next `v*` release, mark the 8 wishes shipped with "Released in v…".
