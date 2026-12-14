// COPY of decision-kinds.ts in hikaru90/ee-mod-coworkers (v1.2.0, pinned in modules.lock.json); only the import
// paths differ (eigen-sdk/official = contracts/sdk/official). The core's catalog needs the module's
// kinds at load, before any bundle is imported; modules/decision-kinds.spec.ts checks this copy against
// the locked bundle's text. Change it only together with a new pin of the module.
import type { DecisionKindSpecFull } from '../../contracts/sdk/official'

// From the module's server/events.ts (the types and limits its kind reads).
/** How much of an event's text Jev reads. */
export const EVENT_STATE_BODY_CHARS = 4_000
/** What the decision log keeps of the text (public channels only). */
export const EVENT_LOG_EXCERPT_CHARS = 200

/** A new channel message as the co-worker heard it (structure, no meaning). */
export type ChannelMessageEvent = {
  kind: 'channel_message'
  /** The message id. */
  id: string
  conversationId: string
  channelName: string
  /** A private channel's text never leaves Jev's state (the log keeps no excerpt). */
  privateChannel: boolean
  /** The thread it is in (a top-level message opens its own). */
  threadRootId: string
  isReply: boolean
  authorId: string
  authorName: string
  body: string
  at: string
}
export type CoworkerEvent = ChannelMessageEvent

/** The input of a coworkers.event_mine decision: the co-worker's role card and the event. */
export type CoworkerEventMineInput = {
  coworker: {
    id: string
    name: string
    title: string | null
    accountabilities: string[]
    lens: string
    accountableHumanId: string | null
  }
  event: CoworkerEvent
}
export type EventMineChoice = 'yes' | 'no'

/**
 * The AI co-workers' decision kinds (plan/phase-ai-coworkers.md C7, plan/phase-company-brain.md §5).
 *
 * `coworkers.event_mine`: a company event (a person's channel message) that did not @mention a
 * co-worker — is it that co-worker's to act on? A yes/no question, so Jev; there is no current
 * judge (a new behaviour), so in shadow it is logged and nothing is acted on
 * (./server/events.ts).
 *
 * ROUTED ONCE (owner, 2026-11-24): the company's assistant reads each message once and routes it.
 * The kind is a `batch` kind: ONE Jev call per message (decideMany) whose state is the event and
 * which asks one question per candidate co-worker, its role card as that question's context.
 * Each co-worker still gets its own decision row (subject = the co-worker, requested by = the
 * message's author, who the call is billed to), so "Would pick up", the labels and the
 * agreement read exactly as before.
 *
 * PROMOTION (a reviewed commit, after decisions.kinds and the profile's "Would pick up" show
 * enough agreement with people's labels): change `status: 'shadow'` to `status: 'enforced'`
 * below. A "yes" then queues one 'event' run that answers in the event's thread.
 *
 * Jev reads the co-worker's role card and the event; the criteria are observations of fit
 * with the role, never a judgment of the people in the event. The log keeps the event's
 * metadata (where, who, when) and, only for a public channel, a short excerpt — never a
 * private channel's text (admins read every log row, and may not be in that channel).
 */

const roleCard = (c: CoworkerEventMineInput['coworker']) => [
  `Name: ${c.name}`,
  `Title: ${c.title ?? '(no title)'}`,
  `Accountabilities:\n${c.accountabilities.map((a) => `- ${a}`).join('\n') || '(none)'}`,
  `Lens: ${c.lens}`,
]

const eventText = (e: CoworkerEventMineInput['event'], audience: string) =>
  [
    '# The event',
    `A ${e.isReply ? 'reply in a thread' : 'new message'} in the channel #${e.channelName}, by ${e.authorName} (a person), at ${e.at}. ${audience}`,
    e.body.length > EVENT_STATE_BODY_CHARS ? `${e.body.slice(0, EVENT_STATE_BODY_CHARS)}\n…(truncated)` : e.body,
  ].join('\n')

export const COWORKER_EVENT_MINE_DEF: DecisionKindSpecFull<CoworkerEventMineInput, EventMineChoice> = {
  id: 'coworkers.event_mine',
  module: 'coworkers',
  title: 'Is this event an AI co-worker’s to act on?',
  instructions:
    'An AI co-worker of the company heard this event without being @mentioned. Is it the co-worker’s to act on now — work that belongs to its role, which it should pick up on its own? Compare the event with the role card: its title, accountabilities and lens.',
  choices: ['yes', 'no'],
  criteria: {
    yes: 'The event asks for work, a decision or an answer inside the co-worker’s accountabilities or lens, and the event does not already name someone else to do it.',
    no: 'The event is outside the co-worker’s accountabilities and lens, has nothing to do (social, thanks, a status note), or already names someone else to do it.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: ({ coworker: c, event: e }) =>
    ['# The AI co-worker (its role card)', ...roleCard(c), '', eventText(e, 'The co-worker is a member of the channel and was not mentioned.')].join('\n'),
  batch: {
    state: ({ event: e }) => eventText(e, 'Every AI co-worker asked about is a member of the channel and was not mentioned.'),
    question: ({ coworker: c }) => ['# The AI co-worker this question is about (its role card)', ...roleCard(c)].join('\n'),
  },
  logInput: ({ coworker: c, event: e }) => ({
    coworkerUserId: c.id,
    eventKind: e.kind,
    eventId: e.id,
    conversationId: e.conversationId,
    threadRootId: e.threadRootId,
    channel: e.channelName,
    privateChannel: e.privateChannel,
    isReply: e.isReply,
    authorId: e.authorId,
    at: e.at,
    bodyChars: e.body.length,
    ...(e.privateChannel ? {} : { excerpt: e.body.length > EVENT_LOG_EXCERPT_CHARS ? `${e.body.slice(0, EVENT_LOG_EXCERPT_CHARS)}…` : e.body }),
  }),
}

/** The kind as the module asks it (a plain spec; the core's catalog, modules/decision-kinds.ts, makes it a kind). */
export const coworkerEventMine = COWORKER_EVENT_MINE_DEF

// ── coworkers.reply_due (wish 7232634b) ─────────────────────────────────────────────────────

/** How much of a message's text Jev reads for reply_due. */
export const REPLY_DUE_STATE_BODY_CHARS = 4_000

/**
 * The input of a coworkers.reply_due decision: a person's message that addressed an AI co-worker
 * (a DM to it, or an @mention), the co-worker's role card, and where it was posted. Structure only.
 */
export type CoworkerReplyDueInput = {
  coworker: { id: string; name: string; title: string | null; lens: string }
  message: {
    id: string
    /** How it reached the co-worker: a DM it is in, or an @mention. */
    trigger: 'dm' | 'mention'
    conversationKind: 'channel' | 'dm'
    isReply: boolean
    authorId: string
    authorName: string
    body: string
  }
}
export type ReplyDueChoice = 'reply' | 'no_reply'

/**
 * `coworkers.reply_due` (wish 7232634b, Ony: "I posted something and the AI generated a reply on its
 * own — not needed when my message already was a summary"): a person's message reached an AI
 * co-worker (a DM, an @mention). Does it call for a reply from the co-worker? A yes/no question, so
 * Jev (AGENTS.md "decision shape picks the engine"); the LLM writes the reply only on `reply`.
 * Enforced from the start (owner wish): `no_reply` queues no turn. The log keeps the message's
 * metadata, never its text (a DM's text is private; admins read every log row).
 */
export const COWORKER_REPLY_DUE_DEF: DecisionKindSpecFull<CoworkerReplyDueInput, ReplyDueChoice> = {
  id: 'coworkers.reply_due',
  module: 'coworkers',
  title: 'Does this message call for a reply from the AI co-worker?',
  instructions:
    'A person posted this message, and it reached an AI co-worker of the company (a direct message to it, or an @mention). Does the message call for a reply from the co-worker — or is it complete on its own, so that a reply would only add noise?',
  choices: ['reply', 'no_reply'],
  criteria: {
    reply: 'The message asks the co-worker something, asks it to do or decide something, asks for its view or feedback, or leaves an open point the co-worker is expected to take up.',
    no_reply: 'The message is complete on its own and asks nothing of the co-worker: a summary, recap, report or status update shared for the record, a thanks or acknowledgement, or a note that needs no answer.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: ({ coworker: c, message: m }) =>
    [
      '# The AI co-worker',
      `Name: ${c.name}`,
      `Title: ${c.title ?? '(no title)'}`,
      `Lens: ${c.lens}`,
      '',
      '# The message',
      `A ${m.isReply ? 'reply in a thread' : 'new message'} by ${m.authorName} (a person) in ${m.conversationKind === 'channel' ? 'a channel, @mentioning the co-worker' : 'a direct message the co-worker is in'}.`,
      m.body.length > REPLY_DUE_STATE_BODY_CHARS ? `${m.body.slice(0, REPLY_DUE_STATE_BODY_CHARS)}\n…(truncated)` : m.body,
    ].join('\n'),
  logInput: ({ coworker: c, message: m }) => ({
    coworkerUserId: c.id,
    messageId: m.id,
    trigger: m.trigger,
    conversationKind: m.conversationKind,
    isReply: m.isReply,
    authorId: m.authorId,
    bodyChars: m.body.length,
  }),
}

/** The kind as the module asks it (the core's catalog makes it a kind). */
export const coworkerReplyDue = COWORKER_REPLY_DUE_DEF
