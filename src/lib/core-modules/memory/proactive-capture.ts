import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * Proactive memory (wish 128d641d, "memory should proactively store important things"): when a
 * person talks with the company brain, what they state that is worth keeping — a fact, a
 * decision, a commitment — lands in their Memory without them asking.
 *
 * "Is there something in this message worth remembering?" is a closed set (keep / skip), so it is
 * Clef's (plan/phase-company-brain.md §5), never a keyword rule. The kind is ENFORCED from the
 * start: there is no current judge (a new behaviour), and nothing is lost on a wrong answer —
 * the person sees every save as a toast and deletes what they did not want. Below KEEP_AT_LEAST
 * nothing is stored (not storing is the safe side), so the kind never asks anyone (threshold 0).
 *
 * What is stored is what the person said, one thought per fact (learn-facts.ts: every fact is backed
 * by words of the message), through the same path as the brain's memory.capture_thought
 * (assistantCaptureThought: their Memory, capture source 'agent', the usual visibility defaults and
 * enrichment). It is an observation of what they said, never a judgment about them.
 *
 * The decision and the writing start with the turn and run alongside the reply (start); the turn settles them
 * when the reply is done (settle) — and stores nothing when the brain already called
 * memory.capture_thought in that turn (no double save). Any failure throws from settle: the chat
 * logs it loud and the reply stands.
 */

export type WorthKeepingInput = { userId: string; text: string }
export type WorthKeepingChoice = 'keep' | 'skip'

/** Clef's confidence in `keep` needed to store: unsure stores nothing. */
export const KEEP_AT_LEAST = 0.6
/** How much of the message the toast shows. */
export const MEMORY_GIST_CHARS = 120
const STATE_CHARS = 4_000

const clip = (s: string, max: number, tail: string) => (s.length > max ? `${s.slice(0, max - tail.length)}${tail}` : s)

export const memoryWorthKeeping = defineDecisionKind<WorthKeepingInput, WorthKeepingChoice>({
  id: 'memory.worth_keeping',
  module: 'memory',
  title: 'Is there something in this chat message worth remembering?',
  instructions:
    'A member wrote this to the company brain in a chat. Does it state something the brain should keep in the member’s memory for later — a fact, a decision, a commitment, a date, a preference, something about the member’s own life or a piece of company knowledge, also when it is only mentioned in a question or a request — or is there nothing to keep?',
  choices: ['keep', 'skip'],
  criteria: {
    keep: 'The message states something that will still matter later: a fact about the company, a customer, a project, the member’s work or the member themselves (family, places, dates, belongings, habits, plans, events), even in passing inside a question or a request; a decision made; a commitment or promise with or without a date; a preference or a rule to follow.',
    skip: 'The message only asks, requests, greets, thanks or reacts without telling anything of its own, only passes on text somebody else wrote, or what it states matters only for this one answer, so there is nothing to keep once the chat is over.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) => ['# Message', clip(i.text, STATE_CHARS, '\n…(truncated)')].join('\n'),
  // The message is the person's private chat: the log keeps only its length.
  logInput: (i) => ({ textChars: i.text.length }),
})

export type WorthKeepingClef = { decisionId: string; choice: WorthKeepingChoice; confidence: number }

export type ProactiveCaptureDeps = {
  /** Clef through decide() (enforced): its answer, or a throw. */
  decide(input: WorthKeepingInput): Promise<WorthKeepingClef>
  /** The message's facts, one self-contained sentence each (learn-facts.ts); none is a valid answer. */
  learn(input: WorthKeepingInput & { sentAt: Date }): Promise<string[]>
  /** The memory.capture_thought path, as the brain for this person: one fact, one thought. */
  capture(userId: string, fact: string): Promise<{ thoughtId: string }>
}

export type ProactiveSaved = { thoughtId: string; gist: string }

export type ProactiveCapture = {
  /** Called once the turn is done: stores the facts when Clef said keep and the brain did not already save. */
  settle(brainCaptured: boolean): Promise<ProactiveSaved[]>
}

/** Starts the decision, and on keep the writing, now (alongside the reply); the turn settles it when it is done. */
export function startProactiveCapture(
  deps: ProactiveCaptureDeps,
  input: WorthKeepingInput,
  sentAt: Date = new Date(),
): ProactiveCapture {
  const text = input.text.trim()
  if (!text) throw new Error('proactive capture needs the person’s message')
  const learned = deps.decide({ userId: input.userId, text }).then((clef) =>
    clef.choice === 'keep' && clef.confidence >= KEEP_AT_LEAST ? deps.learn({ userId: input.userId, text, sentAt }) : [],
  )
  // Held until settle, which rethrows; never an unhandled rejection meanwhile.
  learned.catch(() => undefined)
  return {
    async settle(brainCaptured) {
      const facts = await learned
      if (brainCaptured) return []
      const saved: ProactiveSaved[] = []
      for (const fact of facts) {
        const { thoughtId } = await deps.capture(input.userId, fact)
        saved.push({ thoughtId, gist: clip(fact, MEMORY_GIST_CHARS, '…') })
      }
      return saved
    },
  }
}

/** Live: Clef through decide(), billed to the person; the brain's capture path into their Memory. */
export const liveProactiveCaptureDeps: ProactiveCaptureDeps = {
  async decide(input) {
    const { decide } = await import('$lib/server/decisions/decide')
    const r = await decide(memoryWorthKeeping, input, { requestedBy: input.userId, subjectUserId: input.userId, judge: { none: true } })
    if (r.outcome !== 'decided' || !r.clef) throw new Error(`memory.worth_keeping: Clef gave no answer (${r.outcome}).`)
    return { decisionId: r.decisionId, choice: r.choice, confidence: r.clef.confidence }
  },
  async learn(input) {
    const [{ learnFacts }, { getUserPreferredTimezone }] = await Promise.all([
      import('./learn-facts'),
      import('$lib/server/memory/user-timezone'),
    ])
    return learnFacts({ ...input, timeZone: await getUserPreferredTimezone(input.userId) })
  },
  async capture(userId, fact) {
    const { assistantCaptureThought } = await import('./assistant-writes')
    return assistantCaptureThought(userId, { raw: fact }, { singleFact: true })
  },
}
