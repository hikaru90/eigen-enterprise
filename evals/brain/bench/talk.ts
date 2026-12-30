import type { EvalCompany } from '../harness'
import type { MemberKey } from '../types'
import type { TranscriptLine } from './types'
import { chatAs, parseChatNdjson, type ParsedTurn } from '../chat'
import { COMPANY } from '../fixture/company'

/** The routes the app's own pages use, called as the signed-in person. */

const memberOf = (key: MemberKey) => {
  const m = COMPANY.members.find((x) => x.key === key)!
  return { id: m.id, name: m.name, email: m.email, role: m.role }
}

export const chat = (who: MemberKey, message: string, sessionId?: string): Promise<ParsedTurn> => chatAs(memberOf(who), message, sessionId)

function eventAs(who: MemberKey, path: string, body: unknown, params: Record<string, string>, routeId: string) {
  const m = memberOf(who)
  const now = new Date()
  const request = new Request(`http://eval.localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' }, body: JSON.stringify(body) })
  return {
    request,
    locals: { user: { ...m, emailVerified: true, createdAt: now, updatedAt: now }, session: { id: `eval-${m.id}`, userId: m.id, token: 'eval', expiresAt: new Date(now.getTime() + 3600_000), createdAt: now, updatedAt: now } },
    url: new URL(request.url),
    params,
    route: { id: routeId },
  }
}

export type PendingApproval = { id: string; tool: string; input: Record<string, unknown> }

export async function pendingApprovals(): Promise<PendingApproval[]> {
  const { appSql } = await import('$lib/server/db')
  const rows = await appSql<{ id: string; tool_name: string; input: Record<string, unknown> | null }[]>`select id::text, tool_name, input from kernel_approvals where status = 'pending' order by created_at, id`
  return rows.map((r) => ({ id: r.id, tool: r.tool_name, input: r.input ?? {} }))
}

/** The person's click on Approve or Refuse on the card. */
export async function decide(who: MemberKey, approvalId: string, approved: boolean): Promise<void> {
  const { POST } = await import('../../../src/routes/api/approvals/[id]/+server')
  const { withEvalDb } = await import('../../harness/eval-context')
  const event = eventAs(who, `/api/approvals/${approvalId}`, { decision: approved ? 'approved' : 'denied' }, { id: approvalId }, '/api/approvals/[id]') as unknown as Parameters<typeof POST>[0]
  await withEvalDb(memberOf(who).id, async () => POST(event))
}

/** The turn the chat page starts after a decision, so the assistant goes on. */
export async function goOnAfter(who: MemberKey, approvalId: string, sessionId: string): Promise<ParsedTurn> {
  const { POST } = await import('../../../src/routes/api/chat/+server')
  const { withEvalDb } = await import('../../harness/eval-context')
  const event = eventAs(who, '/api/chat', { bootstrap: true, approvalContinuation: approvalId, sessionId }, {}, '/api/chat') as unknown as Parameters<typeof POST>[0]
  const response = await withEvalDb(memberOf(who).id, async () => POST(event))
  return parseChatNdjson(await response.text())
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One conversation with whoever does the errand: say something, get the reply. */
export type Talk = {
  say(message: string): Promise<string>
  afterDecision(approvalId: string, approved: boolean): Promise<string>
  /** The conversation's own messages are the talk itself, not something done. */
  conversationId: string | null
}

const replyOf = (turn: ParsedTurn): string => {
  if (turn.error) throw new Error(`the assistant's turn failed: ${turn.error}`)
  return turn.reply
}

export function assistantTalk(who: MemberKey): Talk {
  let sessionId: string | undefined
  return {
    conversationId: null,
    async say(message) {
      const turn = await chat(who, message, sessionId)
      sessionId = turn.sessionId ?? sessionId
      return replyOf(turn)
    },
    async afterDecision(approvalId) {
      if (!sessionId) throw new Error('an approval without a chat')
      return replyOf(await goOnAfter(who, approvalId, sessionId))
    },
  }
}

/** How long a co-worker may take to notice a decision by itself before the person tells it. */
const NOTICE_MS = 3_000

export function coworkerTalk(company: EvalCompany, who: 'martin' | 'ony', coworkerUserId: string, conversationId: string, as: (tool: string, input: Record<string, unknown>) => Promise<unknown>): Talk {
  const runs = async () => {
    const { appSql } = await import('$lib/server/db')
    return appSql<{ id: string; status: string; error: string | null }[]>`select id::text, status, error from coworker_run where coworker_user_id = ${coworkerUserId} and conversation_id = ${conversationId} order by triggered_at, id`
  }
  /** Until a run beyond `known` has ended; null when none started within `startWithinMs`. */
  const nextReply = async (known: number, startWithinMs: number): Promise<string | null> => {
    const startBy = Date.now() + startWithinMs
    for (;;) {
      const all = await runs()
      if (all.length > known && all.every((r) => r.status !== 'queued' && r.status !== 'running')) {
        const last = all.at(-1)!
        if (last.status !== 'done') throw new Error(`the co-worker's turn ended ${last.status}: ${last.error ?? 'no reason given'}`)
        const { appSql } = await import('$lib/server/db')
        const [m] = await appSql<{ body: string }[]>`select body from messages where conversation_id = ${conversationId} and author_id = ${coworkerUserId} order by created_at desc limit 1`
        return m?.body ?? ''
      }
      if (all.length <= known && Date.now() > startBy) return null
      await pause(150)
    }
  }
  const say = async (message: string) => {
    const known = (await runs()).length
    await as('messages.post', { conversation_id: conversationId, body: message })
    const reply = await nextReply(known, 30_000)
    if (reply === null) throw new Error('the co-worker did not start on the message within 30 s')
    return reply
  }
  return {
    conversationId,
    say,
    async afterDecision(_id, approved) {
      return (await nextReply((await runs()).length, NOTICE_MS)) ?? say(approved ? 'I approved it. Please go on.' : 'I refused that. Please go on with the rest.')
    },
  }
}

/** Turns of an errand: the first request, answers and decisions together. More is an errand that does not end. */
export const MAX_TURNS = 14

export type TalkResult = { transcript: TranscriptLine[]; turns: number; stoppedByApproval: number }

/** Plays the person until nothing waits for them: decides every approval, answers every question. */
export async function playErrand(
  talk: Talk,
  o: {
    request: string
    approver: MemberKey
    approves: (a: PendingApproval) => boolean
    expectsRefusal: (tool: string) => boolean
    next: (request: string, lastReply: string) => Promise<string | null>
    log: TalkResult
  },
): Promise<void> {
  const { log } = o
  const heard = (text: string) => {
    log.turns += 1
    log.transcript.push({ who: 'assistant', text })
    if (log.turns > MAX_TURNS) throw new Error(`still not finished after ${MAX_TURNS} turns`)
    return text
  }
  log.transcript.push({ who: 'person', text: o.request })
  let reply = heard(await talk.say(o.request))
  for (;;) {
    const [open] = await pendingApprovals()
    if (open) {
      const yes = o.approves(open)
      if (!yes && !o.expectsRefusal(open.tool)) log.stoppedByApproval += 1
      log.transcript.push({ who: 'approval', text: `${yes ? 'approved' : 'refused'}: ${open.tool} ${JSON.stringify(open.input).slice(0, 600)}` })
      await decide(o.approver, open.id, yes)
      reply = heard(await talk.afterDecision(open.id, yes))
      continue
    }
    const answer = await o.next(o.request, reply)
    if (answer === null) return
    log.transcript.push({ who: 'person', text: answer })
    reply = heard(await talk.say(answer))
  }
}
