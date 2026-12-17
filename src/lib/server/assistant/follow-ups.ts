/**
 * The assistant's follow-ups (wish 8ec921d9, 2026-12-03: "when it says it will tell me when …,
 * it has to actually do it"). A promise to come back is a scheduled follow-up: the brain calls
 * assistant.follow_up_schedule in the same reply (discipline: NO EMPTY PROMISES), naming what to
 * check and when. When it is due, the notification tick runs the check as a brain turn in that
 * chat — as the person, through the kernel registry, so it can look at the deploy / the job /
 * the run and report — its reply lands in the chat, and the person gets a notification. If the
 * thing is still not done, the brain says so and schedules the next follow-up itself.
 * A failed check is recorded with its reason (the follow-up's status), never dropped.
 */

import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

export type DueFollowUp = {
  id: string
  userId: string
  agentId: string
  sessionId: string
  checkText: string
  createdAt: Date
}

export type FollowUpNotification = { title: string; body: string; url: string; tag: string }

export type FollowUpDispatchDeps = {
  now?: () => Date
  /** Claims every pending follow-up due at `now` (status → running) and returns them. */
  claimDue(now: Date): Promise<DueFollowUp[]>
  /** Runs the check as a brain turn in the follow-up's chat; resolves to the reply. */
  runCheck(followUp: DueFollowUp): Promise<string>
  /** Writes the reply into the chat (an assistant message of that session). */
  writeReply(followUp: DueFollowUp, reply: string): Promise<void>
  /** Where the notification opens: the conversation. */
  chatUrl(followUp: DueFollowUp): Promise<string>
  /** Pushes to the person's devices; throws when no device took it. */
  notify(userId: string, payload: FollowUpNotification): Promise<void>
  /** The person's UI language for the notification's words (live: their own, else the company's); absent = the ambient locale. */
  localeOf?: (userId: string) => Promise<Locale>
  finish(
    id: string,
    outcome: { status: 'delivered' } | { status: 'failed'; error: string },
  ): Promise<void>
}

export type FollowUpDispatchResult = { processed: number; delivered: number; failed: number }

const NOTIFICATION_BODY_MAX = 160
export const FOLLOW_UP_MAX_DAYS = 30

function notificationBody(reply: string): string {
  const flat = reply.replace(/\s+/g, ' ').trim()
  return flat.length <= NOTIFICATION_BODY_MAX
    ? flat
    : `${flat.slice(0, NOTIFICATION_BODY_MAX - 1)}…`
}

/** The app-made input of a follow-up turn: the brain's own scheduled check, not the person's words. */
export function followUpTurnInput(followUp: DueFollowUp): string {
  return [
    `(This is a follow-up you scheduled at ${followUp.createdAt.toISOString()} — not a message from the person. They are not waiting in the chat; your reply is delivered to them as a notification.)`,
    `What you promised to check: ${followUp.checkText}`,
    'Check it now with your tools, then tell the person the outcome in one short message.',
    'If it is still not done, say so plainly and schedule the next check with assistant.follow_up_schedule in this same reply. Never claim something finished that you did not verify.',
  ].join('\n')
}

export async function dispatchDueFollowUps(
  d: FollowUpDispatchDeps,
): Promise<FollowUpDispatchResult> {
  const now = d.now ? d.now() : new Date()
  const result: FollowUpDispatchResult = { processed: 0, delivered: 0, failed: 0 }
  for (const followUp of await d.claimDue(now)) {
    result.processed += 1
    let reply: string
    try {
      reply = await d.runCheck(followUp)
      if (reply.trim().length === 0) throw new Error('the follow-up turn ended without a reply')
      await d.writeReply(followUp, reply)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      console.error('[follow-up] check failed', { followUpId: followUp.id, error })
      await d.finish(followUp.id, { status: 'failed', error })
      result.failed += 1
      continue
    }
    try {
      await d.notify(followUp.userId, {
        title: m.follow_up_push_title({}, { locale: await d.localeOf?.(followUp.userId) }),
        body: notificationBody(reply),
        url: await d.chatUrl(followUp),
        tag: `follow-up-${followUp.id}`,
      })
    } catch (err) {
      // The reply is in the chat; only the push did not reach a device (logged, like reminder alarms).
      console.warn('[follow-up] push not delivered', {
        followUpId: followUp.id,
        message: err instanceof Error ? err.message : String(err),
      })
    }
    await d.finish(followUp.id, { status: 'delivered' })
    result.delivered += 1
  }
  return result
}

/** When a follow-up is due: exactly one of `in_minutes` (from now) or `at` (an instant), at most 30 days ahead. */
export function followUpDueAt(input: { in_minutes?: number; at?: string }, now: Date): Date {
  const hasMinutes = input.in_minutes !== undefined
  const hasAt = input.at !== undefined
  if (hasMinutes === hasAt) throw new Error('give exactly one of in_minutes or at')
  const dueAt = hasMinutes
    ? new Date(now.getTime() + input.in_minutes! * 60_000)
    : new Date(input.at!)
  if (Number.isNaN(dueAt.getTime())) throw new Error(`not an instant: ${input.at}`)
  if (dueAt.getTime() <= now.getTime()) throw new Error('a follow-up must lie in the future')
  if (dueAt.getTime() - now.getTime() > FOLLOW_UP_MAX_DAYS * 86_400_000) {
    throw new Error(`a follow-up lies at most ${FOLLOW_UP_MAX_DAYS} days ahead`)
  }
  return dueAt
}
