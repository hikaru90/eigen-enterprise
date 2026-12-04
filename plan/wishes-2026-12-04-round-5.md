# Round 5 (2026-12-04): owner decisions, open gaps, new wishes

The owner asked to "check both MCPs, open points … plan, subagents on low, fix, commit, push, release" and then went to bed. These are the decisions from that conversation:

- Drive gets an **S3 storage option** ("storing it on the volume is not the safest place").
- Admins seeing members' private Drive files and contacts is **fine**: under German law the work belongs to the company. That "leak" is closed as by design.
- Website off ≠ no static site. The real complaint: the **assistant keeps bringing up building the website** when it has nothing to say. It has to stop.
- Opper billing: the owner's call, and billing isn't set up yet. No change.
- `/api/memory/export`: must not be reachable. It wasn't open (401 without a session; API keys are refused there), but the owner wants it gone, so it's **removed**.
- Messages status card shown twice: undecided, left alone. Brand → Marketing: not for now.
- Recap "can't be switched on": diagnosed (see below).
- From the questions: Questions for staff gets **edit your own answer**; the brain's turn context is **hybrid now**; **Google + Microsoft calendar sync** gets built (the owner registers the OAuth apps).

## Done inline (orchestrator)

- **Recap.** Both production instances run 0.5.59, and the new recap (S5, no chat gateway, on by default) only came with v0.5.60. 0.5.59's recap still `requires: ['chat-gateway']`, a module no install has, so activation was always refused. There's no activation record on cerberus, so the system seed switches recap on once 0.5.60+ runs. Latent bug: S5 changed recap's code but kept `release.json` at 1.0.0, so a box holding an installed 1.0.0 bundle would keep the old code. Bumped to **1.1.0**.
- `PRODUCTION_BRAIN_TURN_CONTEXT = 'wiki'` (hybrid = the wiki block + the graph/vector retrieval that already runs).
- Removed `/api/memory/export` and `memory-export.ts` (unlinked since 11-2x).

## Streams (worktrees, subagents on low)

| Stream | Scope |
|---|---|
| W1 assistant-no-website | Remove every unprompted website/onboarding nudge from the assistant's context: the onboarding block on ordinary turns, `ORCHESTRATOR_ONBOARDING_PROMPT`'s posture override, the pinned `skip_founding` and its description, stale active `website_founding` journeys, blocks already stored in history and compaction |
| W2 drive-uploads | cerberus 39774b9d: files over 500 MB fail; a folder upload creates folders without files |
| W3 questions-edit | ee-one 16f6c533: edit your own answer in Questions for staff + registry tool |
| W4 calendar-sync | Google + Microsoft two-way sync per `plan/calendar.md` (OAuth per member, fails loud without app credentials) |
| W5 drive-s3 | S3-compatible storage option for Drive blobs, plus a copy of existing blobs |
| W6 ee-hardening | ee update race (3 fixes from the 0.5.59 entry), root `ee.json` watchdog key, notify on `workload.watchdog_restarted`, health read tool |

Then: merge, fix integration, `npm run push -- origin main` (full gate), tag a release, mark the board.
