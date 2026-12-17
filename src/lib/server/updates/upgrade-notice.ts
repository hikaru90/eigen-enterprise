import type { PushNotificationPayload } from '$lib/server/push/send'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'
import { changesBetween, compareVersions, type ChangelogEntry } from '$lib/changelog'

/**
 * The server was upgraded (owner, 2026-12-17): boxes are updated behind the scenes, so the
 * first boot of a newer release tells the company — one web push to the owner and admins, and
 * for everyone a bell item (kind update) listing what changed (src/lib/changelog.ts) that opens
 * What's new. One per version: the version is claimed in upgrade_notices (migration 0292) before
 * anyone is pushed, so neither a restart, the second slot booting, nor a failed push repeats it.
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
  claim(version: string, previous: string | null, announced: boolean): Promise<boolean>
  /** The people pushed about it: owner and admins. */
  recipients(): Promise<string[]>
  push(userId: string, payload: PushNotificationPayload): Promise<unknown>
}

export type UpgradeNoticeResult = { version: string; previous: string | null; notified: number; errors: string[] }

export const upgradedTitle = (version: string) => `eigenEnterprise was updated to ${version}`

/** The changes as the bell and the push show them: one per line, newest release first. */
export function changeLines(entries: readonly ChangelogEntry[]): string[] {
  return entries.flatMap((e) => e.changes)
}

export async function noticeUpgrade(d: UpgradeNoticeDeps): Promise<UpgradeNoticeResult | null> {
  const version = d.appVersion
  const last = await d.lastSeen()
  if (last !== null && compareVersions(version, last) <= 0) return null
  if (last === null && !(await d.hasPeople())) {
    await d.claim(version, null, false)
    return null
  }
  if (!(await d.claim(version, last, true))) return null
  const lines = changeLines(changesBetween(last, version))
  const payload: PushNotificationPayload = {
    title: upgradedTitle(version),
    body: lines.length ? lines.slice(0, 2).join(' ') + (lines.length > 2 ? ` (+${lines.length - 2} more)` : '') : "Open What's new to see what changed.",
    url: WHATS_NEW_HREF,
    tag: `update:${version}`,
  }
  const errors: string[] = []
  let notified = 0
  for (const userId of await d.recipients()) {
    try {
      await d.push(userId, payload)
      notified++
    } catch (err) {
      errors.push(`${userId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { version, previous: last, notified, errors }
}

export type UpgradeNotice = { version: string; previousVersion: string | null; noticedAt: string }

/** The bell's item for the newest announced upgrade, for everyone, while it is recent. */
export function upgradeInboxItem(notice: UpgradeNotice | null, now: Date): InboxSourceItem | null {
  if (!notice) return null
  if (now.getTime() - new Date(notice.noticedAt).getTime() > UPGRADE_BELL_DAYS * 24 * 60 * 60 * 1000) return null
  const lines = changeLines(changesBetween(notice.previousVersion, notice.version))
  return {
    key: `update:${notice.version}`,
    kind: 'update',
    title: upgradedTitle(notice.version),
    detail: lines.length ? lines.join('\n') : "Open What's new to see what changed.",
    href: WHATS_NEW_HREF,
    at: notice.noticedAt,
  }
}
