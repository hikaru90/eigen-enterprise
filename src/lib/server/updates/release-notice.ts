import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import type { PushNotificationPayload } from '$lib/server/push/send'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'

/**
 * A new platform release, announced (wishes 9641ea7f, 31eba3a5): when ee sees a
 * newer signed release than what runs, the owner and admins (updates.manage) get
 * one web push for it — an ordinary notification, so the device plays its sound —
 * that opens Settings → Updates. One per release: the release is claimed in
 * release_notices (migration 0207) before anyone is pushed, so neither a restart
 * nor a failed push repeats it. The bell (notifications.inbox, kind release) keeps
 * the newest announced release until this app runs it.
 */

export const UPDATES_HREF = '/settings/updates'

export type LatestRelease = { release: string; version: string; state: string }

export type ReleaseNoticeDeps = {
  /** ee's newest release and how it compares (kernel.release_status latest); null when none could be looked up. */
  latest(): Promise<LatestRelease | null>
  /** Records the release as announced; false when it already was. */
  claim(release: string, version: string): Promise<boolean>
  /** The people who may update the server: owner and admins. */
  recipients(): Promise<string[]>
  push(userId: string, payload: PushNotificationPayload): Promise<unknown>
  /** A recipient's UI language (live: their own, else the company's); absent = the ambient locale. */
  localeOf?: (userId: string) => Promise<Locale>
}

export type ReleaseNoticeResult = { release: string; notified: number; errors: string[] }

const title = (version: string, locale?: Locale) => m.release_notice_title({ version }, { locale })

export async function noticeNewRelease(d: ReleaseNoticeDeps): Promise<ReleaseNoticeResult | null> {
  const latest = await d.latest()
  if (!latest || latest.state !== 'available') return null
  if (!(await d.claim(latest.release, latest.version))) return null
  const payload = (locale?: Locale): PushNotificationPayload => ({
    title: title(latest.version, locale),
    body: m.release_notice_push_body({}, { locale }),
    url: UPDATES_HREF,
    tag: `release:${latest.release}`,
  })
  const errors: string[] = []
  let notified = 0
  for (const userId of await d.recipients()) {
    try {
      await d.push(userId, payload(await d.localeOf?.(userId)))
      notified++
    } catch (err) {
      errors.push(`${userId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { release: latest.release, notified, errors }
}

export type ReleaseNotice = { release: string; version: string; noticedAt: string }

/** Numeric x.y.z comparison (release versions are always three numbers). */
function newer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  if (pa.length !== 3 || pb.length !== 3 || [...pa, ...pb].some((n) => !Number.isInteger(n))) {
    throw new Error(`release versions must be x.y.z: "${a}", "${b}"`)
  }
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! > pb[i]!
  return false
}

/** The bell's item for the newest announced release, while it is newer than this app. */
export function releaseInboxItem(notice: ReleaseNotice | null, appVersion: string, locale?: Locale): InboxSourceItem | null {
  if (!notice || !newer(notice.version, appVersion)) return null
  return {
    key: `release:${notice.release}`,
    kind: 'release',
    title: title(notice.version, locale),
    detail: m.release_notice_bell_detail({}, { locale }),
    href: UPDATES_HREF,
    at: notice.noticedAt,
  }
}
