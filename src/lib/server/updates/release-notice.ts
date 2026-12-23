import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import { compareVersions } from '$lib/changelog'
import type { ReleaseStatus } from '$lib/kernel/operations-tools'
import type { ReleasePlan } from '$lib/server/ee/client'
import type { PushNotificationPayload } from '$lib/server/push/send'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'
import { installsByItself, planIsStale } from '$lib/updates/install-time'
import { WHATS_NEW_HREF } from './upgrade-notice'

/**
 * A new platform release, announced (wishes 9641ea7f, 31eba3a5). Which of the two applies is what ee
 * says about this server (`managed`), never its address:
 *
 *   self-hosted  ee sees a newer signed release than what runs: the owner and admins (updates.manage)
 *                read that they can install it in Settings → Updates.
 *   hosted       the hosting planned a release for this server (ee's `plan`): everyone in the company
 *                reads that it installs by itself, and roughly when.
 *
 * Either way the owner and admins get one web push per release: it is recorded in release_notices
 * (migrations 0207, 0304) before anyone is pushed, so neither a restart nor a failed push repeats it.
 * The bell (notifications.inbox, kind release) keeps the open notice until this app runs the release,
 * the hosting withdraws its plan, or the plan is long past.
 */

export const UPDATES_HREF = '/settings/updates'

export type AnnouncedRelease = Pick<NonNullable<ReleaseStatus['latest']>, 'release' | 'version' | 'state'>

type NoticeStore = {
  /**
   * Opens the notice: records the release, or brings its row in step (installs_at; not withdrawn).
   * `installsAt` null = a self-hosted server's notice. True only when the release was not recorded yet.
   */
  open(release: string, version: string, installsAt: string | null): Promise<boolean>
  /** Withdraws the open notices that no longer hold: hosted ones only, or every one but `keep`. */
  withdraw(which: { hosted: true } | { keep: string | null }): Promise<void>
  /** The people pushed about it: owner and admins. */
  recipients(): Promise<string[]>
  push(userId: string, payload: PushNotificationPayload): Promise<unknown>
  /** A recipient's UI language (live: their own, else the company's); absent = the ambient locale. */
  localeOf?: (userId: string) => Promise<Locale>
}

export type ReleaseNoticeDeps = NoticeStore & {
  /** The version this app runs (APP_VERSION). */
  appVersion: string
  /** What ee knows without the network: whether the server is hosted, and the planned update. */
  server(): Promise<{ managed: boolean; plan: ReleasePlan | null }>
  /** ee's newest release and how it compares (kernel.release_status latest; asks the release source); null when none could be looked up. */
  latest(): Promise<AnnouncedRelease | null>
}

export type ReleaseNoticeResult = { release: string; notified: number; errors: string[] }

const title = (version: string, locale?: Locale) => m.release_notice_title({ version }, { locale })

async function pushAll(d: NoticeStore, r: { release: string; version: string }, body: (locale?: Locale) => string): Promise<ReleaseNoticeResult> {
  const errors: string[] = []
  let notified = 0
  for (const userId of await d.recipients()) {
    try {
      const locale = await d.localeOf?.(userId)
      await d.push(userId, { title: title(r.version, locale), body: body(locale), url: UPDATES_HREF, tag: `release:${r.release}` })
      notified++
    } catch (err) {
      errors.push(`${userId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { release: r.release, notified, errors }
}

/** Self-hosted: a newer release than what runs is announced once. */
export async function noticeNewRelease(d: NoticeStore & Pick<ReleaseNoticeDeps, 'latest'>): Promise<ReleaseNoticeResult | null> {
  const latest = await d.latest()
  if (!latest || latest.state !== 'newer') return null
  if (!(await d.open(latest.release, latest.version, null))) return null
  return pushAll(d, latest, (locale) => m.release_notice_push_body({}, { locale }))
}

/** Hosted: the notice follows the plan — announced once, moved with it, withdrawn with it. */
export async function syncPlannedRelease(
  d: NoticeStore & Pick<ReleaseNoticeDeps, 'appVersion'>,
  plan: ReleasePlan | null,
  now: Date,
): Promise<ReleaseNoticeResult | null> {
  const news = plan && compareVersions(plan.version, d.appVersion) > 0 && !planIsStale(plan.installsAt, now) ? plan : null
  await d.withdraw({ keep: news?.release ?? null })
  if (!news || !(await d.open(news.release, news.version, news.installsAt))) return null
  return pushAll(d, news, (locale) => installsByItself(news.installsAt, now, locale))
}

/** ee looks a release up on the release source (GitHub): once an hour is plenty. */
export const RELEASE_LOOKUP_MS = 60 * 60 * 1000

/**
 * One tick (every minute): ee's own state is a local read, so a hosted server's notice stays in step
 * with its plan; a self-hosted server asks the release source at most once an hour, also after a failure.
 */
export function releaseNoticeTick(d: ReleaseNoticeDeps): (now: Date) => Promise<ReleaseNoticeResult | null> {
  let lookedUpAt: number | null = null
  return async (now) => {
    const { managed, plan } = await d.server()
    if (managed) return syncPlannedRelease(d, plan, now)
    await d.withdraw({ hosted: true })
    if (lookedUpAt !== null && now.getTime() - lookedUpAt < RELEASE_LOOKUP_MS) return null
    lookedUpAt = now.getTime()
    return noticeNewRelease(d)
  }
}

/** The open notice; `installsAt` null = a self-hosted server's. */
export type ReleaseNotice = { release: string; version: string; noticedAt: string; installsAt: string | null }

/** The bell's item for the open notice, while the release is newer than this app. */
export function releaseInboxItem(
  notice: ReleaseNotice | null,
  reader: { appVersion: string; now: Date; canUpdate: boolean; locale?: Locale },
): InboxSourceItem | null {
  const { appVersion, now, canUpdate, locale } = reader
  if (!notice || compareVersions(notice.version, appVersion) <= 0) return null
  // Installing it is up to the owner and admins; a hosted server's update concerns everyone.
  if (notice.installsAt === null ? !canUpdate : planIsStale(notice.installsAt, now)) return null
  return {
    key: `release:${notice.release}`,
    kind: 'release',
    title: title(notice.version, locale),
    detail: notice.installsAt === null ? m.release_notice_bell_detail({}, { locale }) : installsByItself(notice.installsAt, now, locale),
    href: canUpdate ? UPDATES_HREF : WHATS_NEW_HREF,
    at: notice.noticedAt,
  }
}
