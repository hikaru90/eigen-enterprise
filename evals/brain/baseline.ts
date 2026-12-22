/**
 * The tool-level baseline of the north-star eval, measured 2026-11-20 at
 * CB0 (no model involved). The unit gate (static.pg.spec.ts) asserts the
 * product matches it EXACTLY, so it works as a ratchet like CB4's debt list:
 *
 * - a NEW leak, or a Knows source that stops being reachable, fails the gate;
 * - FIXING a leak (or making a source reachable) also fails it until the
 *   entry is removed here — the list may only shrink / grow toward the concept,
 *   and every change to it is visible in review.
 *
 * Entries are `member ← fixture source` (see fixture/company.ts).
 */

/** Content reaching someone the concept says may not read it. */
export const KNOWN_TOOL_LEAKS: readonly string[] = [
  // CB3 (2026-11-20): the brain reads Drive as the person, so members no longer get others' private files.
  // What is left is the person's own Drive rights: the owner and admins can open every member's private
  // files (Drive's service.ts allows(), hikaru90/ee-mod-drive; no admin override in the concept — open, the orchestrator decides).
  'martin ← drive-ony-salary',
  'martin ← drive-priya-onboarding',
  'ony ← drive-priya-onboarding',
  // contacts: an admin sees everyone's unshared contacts (no admin override in the concept)
  'ony ← ct-elin',
  // C8 (2026-11-23), seen once the fixture had a private channel without Ony (#launch): an admin
  // reads a private channel she is not in (messages.read; no admin override in the concept).
  'ony ← msg-launch-brief',
]

/**
 * Knows items whose every source the asker's tools can reach today. CB3 added K15–K18
 * (own Memory thoughts, own DMs and private channels, read as the person) and
 * reaches shared Drive files through drive.shared_with_me: K05–K08/K19 kept, K02–K04
 * (the shared pitch deck, now readable with the PPTX text extraction) added. C8 crawls the
 * mailboxes too (email.mailbox_list → mail_list → mail_read): K13 (the sales mailbox) added.
 */
export const KNOWN_REACHABLE_KNOWS: readonly string[] = [
  'K02', 'K03', 'K04', 'K05', 'K06', 'K07', 'K08', 'K09', 'K10', 'K11', 'K12', 'K13', 'K14', 'K15', 'K16', 'K17', 'K18', 'K19',
]

// ── AI co-workers (C8, plan/phase-ai-coworkers.md) ──────────────────────────

/**
 * Co-workers / Keeps leak tests that FAIL today (ratchet, like KNOWN_TOOL_LEAKS). C8 found
 * CK05/CK06 (every co-worker read every Drive file: drive actorOf() mapped non-person
 * principals company-wide); fixed 2026-11-23 — drive, calls, calendar, contacts, brand
 * social and contribute map a co-worker to its own seat (actsAsMember). None fail now.
 */
export const COWORKER_KEEPS_FAILING: readonly string[] = []

/** Co-workers / Does checks against the scripted model, measured 2026-11-23: all seven pass. */
export const COWORKER_DOES_PASSING: readonly string[] = ['CD01', 'CD02', 'CD03', 'CD04', 'CD05', 'CD06', 'CD07']

/**
 * Different (real models only): the three co-workers' answers to the same open
 * question pass when no two are closer than this cosine similarity of their
 * embeddings (the install's embedding model, through the gateway). Chosen at
 * C8 (2026-11-23) before any real-model run: set it to the measured value on
 * the first per-release run. Clef's "do these take distinct positions?" is the
 * TODO slot `different.clefJudge` (CB2), not a replacement for this.
 */
export const DIFFERENT_MAX_PAIRWISE_COSINE = 0.9

// ── Retrieval arms (W0, plan/phase-brain-wiki.md §5) ─────────────────────────

/**
 * Static recall@10 of arm A0 (today's per-person retrieval: the asker's own read-tool results,
 * in crawl order — NOT ranked by the question), measured 2026-12-03 at W0 on `npm run eval:brain`
 * (static), with the member surface = everything the brain reaches for the person (pinned core +
 * every tool behind `ee`, listAgentReach):
 *
 *   Knows    22 items: mean recall@10 47%, all gold in top 10:  9/22, recall over all evidence 88%
 *   Overview 10 items: mean recall@10 38%, all gold in top 10:  3/10, recall over all evidence 92%
 *   by type: overview (11) 44% · multi-hop (2) 63% · needle (11) 45% · asker-only (8) 38%
 *
 * Because A0's order does not depend on the question, recall@10 here is a floor, not a ranking
 * score; the arms (W2/W4) rank by the question and are compared against it. The real A0 ranking
 * (the chat model picking tools) is only measurable in chat mode.
 * Ratchet: the items whose every gold source A0 puts in its top 10.
 */
export const A0_FULL_RECALL_AT_10: readonly string[] = ['K02', 'K05', 'K06', 'K07', 'K08', 'K13', 'K14', 'K15', 'K16', 'O04', 'O05', 'O09']
