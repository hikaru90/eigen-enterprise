# Wishes round 2 — 2026-12-01 (evening) — ee-one + os.cerberusblue.com boards

Owner: "integrate the next round of contributions from both mcps and make sure to use subagents on low. mark them as done when you finish. ill be away, youll have to figure it out"

Source: `contribute.list` on ee-one (18 new `requested`) and os.cerberusblue.com (2 new local `requested`; the hub mirrors ee-one, plus light mode 41ad3156 from another install, already shipped as `f9bb6573`). Base: main `b30686c6` (v0.5.53). Both servers run v0.5.53, so the 12-01 round's in-progress wishes are live and get marked shipped.

## Not mine: uncommitted work in the main checkout
The main checkout carries the owner's uncommitted "app env variables: delete, show, copy" (awaiting their look). Nothing here touches it. Streams branch from `b30686c6`; merges that would collide with those files wait.

## Workstreams (one low-effort subagent each, own worktree, disjoint files)

| # | Stream | Wishes | Scope | Migration |
|---|---|---|---|---|
| A | Assistant UI | b1790492 History opens the real chat, not an event list; 16732ac7 Cmd-K full-screen animates + Ctrl+K on Windows | assistant panel / chat history / command palette | — |
| B | Brain memory | 128d641d memory proactively stores important things (Jev decides "worth keeping", closed set); 390d1756 memory stored → toast; star in "Ask the company brain" → brain icon with a +1 animation per new memory | orchestrator post-turn, memory capture, chat composer icon | 0215 |
| C | Calls | a88020a2 call ends when one person leaves (should end only when one is left); cerberus d5767e13 invite through a link in every call | `modules/calls` | — |
| D | Sidebar | 89aa9432 collapsed sidebar = icon rail, still usable; 8ac386b0 user menu bottom-left overlaid by the content (fit the sidebar or float upward) | app shell sidebar | — |
| E | Dashboard | 52296ec4 Needs-you twice (drop the mockup); ab07738a "Recap needs chat-gateway: switch on chat-gateway first" names a module that does not exist; 08491748 feature-tile switches green on / orange-red off | dashboard | — |
| F | Memory UI | ddbc87b4 drop the eigenmesh "your memory, not theirs" onboarding; 017f9ff5 the co-worker step stays open after "Got it"; 7703e12c scrolling up stops when the pointer is in the lower section | memory pages | — |
| G | People | 830cd748 edit + delete contacts; 81f2b4a7 former members keep their name, shown "(former member)"; 979cad5c backup email for sign-in codes, with an explanation | contacts, members, account settings | 0216, 0217 |
| H | Tool dates | 537acc00 + a18e48b2 Drive tools return timestamps as `{}` | tool output serialization (kernel / MCP) + drive | — |
| I | Updates copy | cerberus a0c605ec "Watch it for 30 minutes…" — unclear what the person must do | settings/updates | — |
| J | App usage | 2e591a0e bandwidth + memory per website app | ee daemon metrics + website apps | 0218 |

Migration numbers are fixed in advance so parallel branches merge without journal collisions.

## Rules for every stream
AGENTS.md binds: TDD, no fallbacks, no string heuristics (closed-set decisions = Jev + schema), every new action/read is a registry tool (CLI parity, `ui-parity.ts`), no `$effect` control flow, migrations expand-only with a journal entry, removals reported. No e2e runs (owner rule), no push, no release.

## Decisions (owner may veto)
- Board: every wish built in this round is marked **shipped** with a note saying it arrives with the next update (owner: "mark them as done").
- J touches the same files as the uncommitted env-variable work; it is merged only if those files are committed by then, else it stays on its branch.
