import { dashboardSectionHref } from '../../contracts/sdk/official'
import type { RecapDeps, RecapMember } from './types'
import { recapMessages } from './messages'
import { dashboardSections } from './published/dashboard'
import { gatherFacts, hasActivity } from './facts'
import { assertTimeZone, isDue, localClock } from './time'
import { FIRST_WINDOW_MS } from './types'

/**
 * One member's daily recap, end to end (types.ts has the shape): their switch → their time zone
 * (their own, else the company's; none → no recap, said so) → their morning → claim the day (once
 * per member per local day, also across processes) → facts by code → nothing happened: recorded,
 * nothing sent → else one written text, stored (the bell shows it) and pushed to their devices.
 */

export type RecapOutcome =
  | { status: 'off' }
  | { status: 'no_time_zone' }
  | { status: 'not_due' }
  | { status: 'already'; day: string }
  | { status: 'empty'; day: string }
  | { status: 'sent'; day: string; text: string; push: 'sent' | 'no_device' | 'failed' }

/** Where a recap's bell item and push open: the dashboard. */
export const RECAP_HREF = dashboardSectionHref(dashboardSections[0].id)

/** Whether the member has the recap on (no choice yet = on). */
export async function memberEnabled(d: Pick<RecapDeps, 'store'>, memberId: string): Promise<boolean> {
  return (await d.store.memberChoices([memberId])).get(memberId) ?? true
}

/** The member's time zone for the recap and where it comes from; null when there is none. */
export async function recapTimeZone(
  d: Pick<RecapDeps, 'store' | 'memberTimeZone'>,
  memberId: string,
): Promise<{ timeZone: string; from: 'you' | 'company' } | null> {
  const own = (await d.memberTimeZone(memberId))?.trim()
  if (own) return { timeZone: assertTimeZone(own), from: 'you' }
  const company = await d.store.companyTimeZone()
  return company ? { timeZone: assertTimeZone(company), from: 'company' } : null
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * `force`: run now (recap.run_now) without waiting for the morning; still once per day.
 * Throws when the facts or the text could not be made (recorded as failed, tried again later).
 */
export async function runRecapFor(d: RecapDeps, member: RecapMember, opts: { force: boolean }): Promise<RecapOutcome> {
  if (!(await memberEnabled(d, member.id))) return { status: 'off' }
  const zone = await recapTimeZone(d, member.id)
  if (!zone) return { status: 'no_time_zone' }
  const now = d.now()
  if (!opts.force && !isDue(now, zone.timeZone)) return { status: 'not_due' }
  const { day } = localClock(now, zone.timeZone)

  const previous = await d.store.lastFinishedBefore(member.id, day)
  const held = await d.store.ofDay(member.id, day)
  // A failed day is tried again over its own window; a new day starts where the last recap ended.
  const windowStart = held?.windowStart ?? previous?.windowEnd ?? new Date(now.getTime() - FIRST_WINDOW_MS)
  const windowEnd = held?.windowEnd ?? now
  const claim = await d.store.claim({ memberId: member.id, day, timeZone: zone.timeZone, windowStart, windowEnd, at: now })
  if (!claim) return { status: 'already', day }

  let text: string | null
  try {
    const facts = await gatherFacts(d, member, { from: claim.windowStart, to: claim.windowEnd, timeZone: zone.timeZone, day })
    text = hasActivity(facts) ? await d.write({ memberId: member.id, name: member.name, locale: await d.locale(member.id), facts }) : null
  } catch (err) {
    await d.store.fail(claim.id, message(err), d.now())
    throw err
  }

  const event = {
    memberId: member.id,
    day,
    windowStart: claim.windowStart.toISOString(),
    windowEnd: claim.windowEnd.toISOString(),
  }
  if (text === null) {
    await d.store.finish(claim.id, { status: 'empty', body: null }, d.now())
    await d.emit({ ...event, status: 'empty' })
    return { status: 'empty', day }
  }

  // Stored first: the bell shows it whether or not a device takes the push.
  await d.store.finish(claim.id, { status: 'sent', body: text }, d.now())
  let push: 'sent' | 'no_device' | 'failed'
  try {
    const locale = await d.locale(member.id)
    push = await d.push(member.id, { title: recapMessages.t('recap_push_title', locale), body: text, url: RECAP_HREF, tag: `recap-${day}` })
  } catch (err) {
    console.error('[recap] push failed (the recap is on the bell)', { memberId: member.id, day, message: message(err) })
    push = 'failed'
  }
  await d.emit({ ...event, status: 'sent', push })
  return { status: 'sent', day, text, push }
}

export type DueRunSummary = { members: number; sent: number; empty: number; failed: number; skipped: number }

/** One tick: every member whose morning it is. One member's failure is logged; the rest still run. */
export async function runDueRecaps(d: RecapDeps): Promise<DueRunSummary> {
  const members = await d.members()
  const out: DueRunSummary = { members: members.length, sent: 0, empty: 0, failed: 0, skipped: 0 }
  for (const member of members) {
    try {
      const r = await runRecapFor(d, member, { force: false })
      if (r.status === 'sent') out.sent += 1
      else if (r.status === 'empty') out.empty += 1
      else out.skipped += 1
    } catch (err) {
      out.failed += 1
      console.error('[recap] a member’s recap failed (tried again on a later tick today)', { memberId: member.id, message: message(err) })
    }
  }
  return out
}
