import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import type { PushNotificationPayload } from '$lib/server/push/send'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'
import { changesBetween, compareVersions, type ChangelogEntry } from '$lib/changelog'

/**
 * The server was upgraded (owner, 2026-12-17): boxes are updated behind the scenes, so the
 * first boot of a newer release tells the company — one web push to the owner and admins, and
 * for everyone a bell item (kind update) listing what changed (src/lib/changelog.ts) that opens
 * What's new. One per version: the version is claimed in upgrade_notices (migration 0292) before
 * anyone is pushed, so neither a restart, the second slot booting, nor a failed push repeats it.
 * Only a published release is an update to it: a server that installs builds from a folder (ee's release
 * source `dir`, like the box we look at our own work on) just moves its version number along, so there the
 * title says the version is out and the lines still say what changed. ee is asked before the version is
 * claimed, and what it said is kept (`installed_release`, migration 0304): an ee that can't be read is
 * asked again, never guessed about.
 * A rollback to an older release (or the same one again) tells nobody. A fresh install's first
 * version is recorded silently: there is nobody yet who saw an older one.
 */

export const WHATS_NEW_HREF = '/whats-new'
/** The bell keeps the newest upgrade this long. */
export const UPGRADE_BELL_DAYS = 14

export type UpgradeNoticeDeps = {
  /** The version this app runs (APP_VERSION). */
  appVersion: string
  /** The newest version recorded in upgrade_notices; null before the first boot with this table. */
  lastSeen(): Promise<string | null>
  /** Whether the company has anyone signed up (an existing install, not a fresh box). */
  hasPeople(): Promise<boolean>
  /** Records the version; false when it already was (another slot or an earlier boot). */
  claim(row: { version: string; previous: string | null; announced: boolean; installedRelease: boolean }): Promise<boolean>
  /** Whether this server installs published releases (it is hosted, or ee's release source is not a folder); throws when ee can't be read. */
  installsReleases(): Promise<boolean>
  /** The people pushed about it: owner and admins. */
  recipients(): Promise<string[]>
  push(userId: string, payload: PushNotificationPayload): Promise<unknown>
  /** A recipient's UI language (live: their own, else the company's); absent = the ambient locale. */
  localeOf?: (userId: string) => Promise<Locale>
}

export type UpgradeNoticeResult = { version: string; previous: string | null; notified: number; errors: string[] }

export const upgradedTitle = (version: string, installedRelease: boolean, locale?: Locale) =>
  installedRelease ? m.upgrade_notice_title({ version }, { locale }) : m.release_notice_title({ version }, { locale })

/** The changes as the bell and the push show them: one per line, newest release first. */
export function changeLines(entries: readonly ChangelogEntry[]): string[] {
  return entries.flatMap((e) => e.changes)
}

export async function noticeUpgrade(d: UpgradeNoticeDeps): Promise<UpgradeNoticeResult | null> {
  const version = d.appVersion
  const last = await d.lastSeen()
  if (last !== null && compareVersions(version, last) <= 0) return null
  if (last === null && !(await d.hasPeople())) {
    // Never shown (nobody to tell), so what was installed is not asked.
    await d.claim({ version, previous: null, announced: false, installedRelease: true })
    return null
  }
  const installedRelease = await d.installsReleases()
  if (!(await d.claim({ version, previous: last, announced: true, installedRelease }))) return null
  const lines = changeLines(changesBetween(last, version))
  const payload = (locale?: Locale): PushNotificationPayload => ({
    title: upgradedTitle(version, installedRelease, locale),
    body: lines.length
      ? lines.length > 2
        ? m.upgrade_notice_push_body_more({ changes: lines.slice(0, 2).join(' '), count: lines.length - 2 }, { locale })
        : lines.slice(0, 2).join(' ')
      : m.upgrade_notice_open_whats_new({}, { locale }),
    url: WHATS_NEW_HREF,
    tag: `update:${version}`,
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
  return { version, previous: last, notified, errors }
}

/** At boot ee may not answer yet (the installer restarts it): asked again this often, this many times. */
export const UPGRADE_NOTICE_TRIES = 10
export const UPGRADE_NOTICE_RETRY_MS = 60 * 1000

/** noticeUpgrade until it went through once; each failure is reported, after the last one the next boot tries again. */
export async function noticeUpgradeAtBoot(
  d: UpgradeNoticeDeps,
  o: { wait: () => Promise<void>; failed: (err: unknown, attempt: number) => void },
): Promise<UpgradeNoticeResult | null> {
  for (let attempt = 1; attempt <= UPGRADE_NOTICE_TRIES; attempt++) {
    if (attempt > 1) await o.wait()
    try {
      return await noticeUpgrade(d)
    } catch (err) {
      o.failed(err, attempt)
    }
  }
  return null
}

export type UpgradeNotice = { version: string; previousVersion: string | null; noticedAt: string; installedRelease: boolean }

/** The bell's item for the newest announced upgrade, for everyone, while it is recent. */
export function upgradeInboxItem(notice: UpgradeNotice | null, now: Date, locale?: Locale): InboxSourceItem | null {
  if (!notice) return null
  if (now.getTime() - new Date(notice.noticedAt).getTime() > UPGRADE_BELL_DAYS * 24 * 60 * 60 * 1000) return null
  const lines = changeLines(changesBetween(notice.previousVersion, notice.version))
  return {
    key: `update:${notice.version}`,
    kind: 'update',
    title: upgradedTitle(notice.version, notice.installedRelease, locale),
    detail: lines.length ? lines.join('\n') : m.upgrade_notice_open_whats_new({}, { locale }),
    href: WHATS_NEW_HREF,
    at: notice.noticedAt,
  }
}
