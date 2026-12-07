import type { CheckState } from './state'
import type { SecurityStore } from './store'
import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import { LISTING_CHECKS, SECURITY_CHECKS, SECURITY_HREF, SECURITY_STATUSES, type SecurityView } from '$lib/security/types'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'
import type { PushNotificationPayload } from '$lib/server/push/send'
import { runChecks, type SecuritySources } from './checks'
import { checkText, checkTitle } from './text'

export const DAILY_MS = 24 * 60 * 60_000

export type SecurityDeps = {
  store: SecurityStore
  sources(now: Date): SecuritySources
  /** The owner and admins, each with the language they read. */
  admins(): Promise<Array<{ id: string; locale: Locale }>>
  push(userId: string, payload: PushNotificationPayload): Promise<unknown>
  /** Names by user id, for "accepted by"; a person who left may have none. */
  names(ids: string[]): Promise<Map<string, string>>
  now?: () => Date
}

const clock = (d: SecurityDeps) => (d.now ? d.now() : new Date())

export type SecurityRunResult = { announced: string[]; pushErrors: string[] }

/** Runs the checks; null while another run is going on, or with `daily` when today's run is done. */
export async function runSecurityChecks(d: SecurityDeps, trigger: 'daily' | 'manual'): Promise<SecurityRunResult | null> {
  const now = clock(d)
  // A server nobody owns yet has nobody to tell, and half of it is not set up.
  if (trigger === 'daily' && (await d.admins()).length === 0) return null
  if (!(await d.store.claimRun(now, trigger === 'daily' ? new Date(now.getTime() - DAILY_MS) : undefined))) return null
  let announce: CheckState[]
  try {
    const { results, failures } = await runChecks(d.sources(now))
    if (failures.length) console.warn('[security] could not check', failures)
    announce = await d.store.saveRun(results, clock(d))
  } catch (err) {
    await d.store.releaseRun()
    throw err
  }
  // Recorded as told before anyone is pushed: a failed push is not repeated daily (the bell has it).
  const pushErrors = announce.length ? await pushAdmins(d, announce) : []
  if (pushErrors.length) console.error('[security] some pushes failed', { errors: pushErrors })
  return { announced: announce.map((c) => c.checkId), pushErrors }
}

async function pushAdmins(d: SecurityDeps, found: CheckState[]): Promise<string[]> {
  const errors: string[] = []
  for (const admin of await d.admins()) {
    const first = checkText(found[0]!, admin.locale).found
    const o = { locale: admin.locale }
    try {
      await d.push(admin.id, {
        title: m.security_push_title({}, o),
        body: found.length > 1 ? m.security_push_more({ found: first, count: found.length - 1 }, o) : first,
        url: SECURITY_HREF,
        tag: 'security',
      })
    } catch (err) {
      errors.push(`${admin.id}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return errors
}

/** Critical first, then attention, could not check, ok; inside one, the order of the checks. */
const rank = (c: CheckState) => SECURITY_STATUSES.indexOf(c.status) * 100 + SECURITY_CHECKS.indexOf(c.checkId)

export async function securityView(d: SecurityDeps, locale: Locale): Promise<SecurityView> {
  const { checks, history, finishedAt, running } = await d.store.read()
  const people = [...checks.map((c) => c.acceptedBy), ...history.map((h) => h.byUser)].filter((id) => id !== null)
  const names = await d.names([...new Set(people)])
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null)
  // A finding accepted before its source failed is "could not check" now, not accepted.
  const accepted = (c: CheckState) => c.acceptedAt !== null && c.status !== 'unknown'
  const count = (status: CheckState['status']) => checks.filter((c) => c.status === status && !accepted(c)).length
  return {
    lastCheckedAt: finishedAt?.toISOString() ?? null,
    running,
    counts: {
      critical: count('critical'),
      attention: count('attention'),
      unknown: count('unknown'),
      ok: checks.filter((c) => c.status === 'ok' && !LISTING_CHECKS.includes(c.checkId)).length,
      accepted: checks.filter(accepted).length,
    },
    checks: [...checks]
      .sort((a, b) => rank(a) - rank(b))
      .map((c) => ({
        id: c.checkId,
        status: c.status,
        ...checkText(c, locale),
        listing: LISTING_CHECKS.includes(c.checkId),
        since: c.openSince?.toISOString() ?? null,
        accepted: accepted(c) ? { at: c.acceptedAt!.toISOString(), by: nameOf(c.acceptedBy), note: c.acceptedNote! } : null,
      })),
    history: history.map((h) => ({
      id: h.id,
      at: h.at.toISOString(),
      event: h.event,
      checkId: h.checkId,
      title: checkTitle(h.checkId, locale),
      status: h.status,
      by: nameOf(h.byUser),
      note: h.note,
    })),
  }
}

/** The bell's items: the critical findings admins were told about, until resolved or accepted. */
export function securityInboxItems(checks: CheckState[], locale: Locale): InboxSourceItem[] {
  return checks.map((c) => ({
    key: `security:${c.checkId}:${c.notifiedAt!.toISOString()}`,
    kind: 'security' as const,
    title: m.security_push_title({}, { locale }),
    detail: `${checkTitle(c.checkId, locale)}: ${checkText(c, locale).found}`,
    href: SECURITY_HREF,
    at: c.notifiedAt!.toISOString(),
  }))
}
