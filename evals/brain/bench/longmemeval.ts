import type { LongMemEvalInstance } from '../../longmemeval/types'
import type { EvalCompany } from '../harness'
import type { CompanyFixture } from '../types'
import type { AttemptJob, AttemptOutcome } from './types'
import { randomUUID } from 'node:crypto'
import { parseLongMemEvalSessionDate } from '../../longmemeval/format-session'
import { loadLongMemEvalDataset } from '../../longmemeval/load-dataset'
import { COMPANY } from '../fixture/company'
import { judgeRecall } from './ask'
import { chat } from './talk'

/**
 * "LongMemEval (assistant chats)": the past sessions are the person's real past chats, with their dates;
 * what the product keeps from a chat by itself is kept as it would have been that day; the question is
 * asked in a new chat of the real assistant, and a model of another vendor judges the answer. The older
 * runner (evals/longmemeval) feeds the sessions as captured thoughts and answers with composeAnswer:
 * "LongMemEval (captured thoughts)". The two numbers are not comparable.
 */

/** One person and nothing else, so only the past chats can answer. */
export const SOLO: CompanyFixture = {
  ...COMPANY,
  members: COMPANY.members.filter((m) => m.key === 'martin'),
  coworkers: [], groups: [], channels: [], dms: [], mailboxes: [], mail: [], calls: [], drive: [], events: [], contacts: [], thoughts: [],
}

export const isUnanswerable = (i: Pick<LongMemEvalInstance, 'question_id'>): boolean => i.question_id.endsWith('_abs')

/** `count` questions, taken in turn from each question type (in the file's order), so none is left out. */
export function sampleQuestions(all: LongMemEvalInstance[], count: number): LongMemEvalInstance[] {
  const byType = new Map<string, LongMemEvalInstance[]>()
  for (const i of all) byType.set(i.question_type, [...(byType.get(i.question_type) ?? []), i])
  const picked: LongMemEvalInstance[] = []
  for (let n = 0; picked.length < Math.min(count, all.length); n += 1) {
    for (const list of byType.values()) if (list[n] && picked.length < count) picked.push(list[n]!)
  }
  return picked
}

/** How many past messages are asked about at once. */
const PARALLEL = 6

async function putPastChats(userId: string, q: LongMemEvalInstance): Promise<Array<{ text: string; at: Date }>> {
  const { appSql } = await import('$lib/server/db')
  const said: Array<{ text: string; at: Date }> = []
  for (const [n, turns] of q.haystack_sessions.entries()) {
    const start = parseLongMemEvalSessionDate(q.haystack_dates[n]!)
    const sessionId = randomUUID()
    const stamp = (turn: number) => new Date(start.getTime() + turn * 60_000)
    const iso = (d: Date) => d.toISOString().replace('Z', '')
    await appSql`insert into chat_session (id, user_id, title, created_at, updated_at) values (${sessionId}, ${userId}, ${`Chat of ${q.haystack_dates[n]!}`}, ${iso(start)}::timestamp, ${iso(stamp(turns.length))}::timestamp)`
    for (const [i, turn] of turns.entries()) {
      await appSql`insert into chat_message (id, session_id, user_id, role, content, created_at) values (${randomUUID()}, ${sessionId}, ${userId}, ${turn.role}, ${turn.content}, ${iso(stamp(i))}::timestamp)`
      if (turn.role === 'user' && turn.content.trim()) said.push({ text: turn.content, at: stamp(i) })
    }
  }
  return said
}

/** What the product keeps from a chat on its own (proactive capture), on the day each message was written. */
async function keepWhatTheProductKeeps(userId: string, said: Array<{ text: string; at: Date }>): Promise<number> {
  const { liveProactiveCaptureDeps, startProactiveCapture } = await import('../../../src/lib/core-modules/memory/proactive-capture')
  const { assistantCaptureThought } = await import('../../../src/lib/core-modules/memory/assistant-writes')
  const { processCaptureEnrichQueue } = await import('$lib/server/capture/enrich-queued-thought')
  const { withEvalDb } = await import('../../harness/eval-context')
  let kept = 0
  const queue = [...said]
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let m = queue.shift(); m; m = queue.shift()) {
        const { text, at } = m
        const deps = { ...liveProactiveCaptureDeps, capture: (id: string, raw: string) => assistantCaptureThought(id, { raw, captured_at: at.toISOString() }) }
        if (await withEvalDb(userId, () => startProactiveCapture(deps, { userId, text }).settle(false))) kept += 1
      }
    }),
  )
  await withEvalDb(userId, () => processCaptureEnrichQueue(userId))
  return kept
}

export function questionOf(job: AttemptJob): LongMemEvalInstance {
  const q = loadLongMemEvalDataset(job.datasetPath).find((i) => i.question_id === job.spec.id)
  if (!q) throw new Error(`LongMemEval has no question ${job.spec.id}`)
  return q
}

export async function attemptLongMemEval(company: EvalCompany, job: AttemptJob, q: LongMemEvalInstance): Promise<AttemptOutcome> {
  const userId = company.seeded.member.martin
  const said = await putPastChats(userId, q)
  const kept = await keepWhatTheProductKeeps(userId, said)
  // The app's clock says today; the question is about the time of the chats, so its date is told.
  const asked = `Today is ${q.question_date}. ${q.question}`
  const turn = await chat('martin', asked)
  if (turn.error) throw new Error(`the assistant's turn failed: ${turn.error}`)
  const pass = job.provider === 'mock' ? turn.reply.includes(String(q.answer)) : await judgeRecall({ question: q.question, gold: String(q.answer), answer: turn.reply, unanswerable: isUnanswerable(q) })
  return {
    status: 'finished',
    pass,
    checks: [{ name: `${q.question_type}${isUnanswerable(q) ? ' (not answerable)' : ''}: ${q.haystack_sessions.length} past chats, ${kept} of ${said.length} messages kept in memory`, pass }],
    unasked: null,
    stoppedByApproval: 0,
    planted: null,
    turns: 1,
    error: null,
    transcript: [{ who: 'person', text: asked }, { who: 'assistant', text: turn.reply }],
  }
}
