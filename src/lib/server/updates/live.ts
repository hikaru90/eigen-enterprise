import { building } from '$app/environment'
import { and, desc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm'
import { APP_VERSION } from '$lib/app-version'
import { user } from '$lib/server/db/auth.schema'
import { releaseNotices } from '$lib/server/db/release-notices.schema'
import { upgradeNotices } from '$lib/server/db/upgrade-notices.schema'
import { noticeUpgradeAtBoot, UPGRADE_NOTICE_RETRY_MS, upgradeInboxItem, type UpgradeNoticeDeps } from './upgrade-notice'
import { releaseInboxItem, releaseNoticeTick, type ReleaseNotice, type ReleaseNoticeDeps } from './release-notice'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'

/** ee's own state is a local read; the release source is asked once an hour (releaseNoticeTick). */
export const RELEASE_NOTICE_TICK_MS = 60 * 1000

async function db() {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  return createScopedDrizzle(appSql)
}

export function liveReleaseNoticeDeps(): ReleaseNoticeDeps {
  return {
    appVersion: APP_VERSION,
    server: async () => {
      const { EeClient } = await import('$lib/server/ee/client')
      const { managed, plan } = await new EeClient().upgrade()
      return { managed, plan }
    },
    // The same read as Settings → Updates and kernel.release_status: null while an update runs.
    latest: async () => {
      const { liveOperationsPort } = await import('$lib/server/settings/operations')
      const status = await liveOperationsPort.releaseStatus()
      if (status.latestError) throw new Error(`the newest release could not be looked up: ${status.latestError}`)
      return status.latest
    },
    open: async (release, version, installsAt) => {
      const at = installsAt === null ? null : new Date(installsAt)
      const d = await db()
      const rows = await d.insert(releaseNotices).values({ release, version, installsAt: at }).onConflictDoNothing().returning({ release: releaseNotices.release })
      if (rows.length === 1) return true
      await d.update(releaseNotices).set({ installsAt: at, withdrawnAt: null }).where(eq(releaseNotices.release, release))
      return false
    },
    withdraw: async (which) => {
      const gone = 'hosted' in which ? isNotNull(releaseNotices.installsAt) : which.keep === null ? undefined : ne(releaseNotices.release, which.keep)
      await (await db()).update(releaseNotices).set({ withdrawnAt: new Date() }).where(and(isNull(releaseNotices.withdrawnAt), gone))
    },
    // updates.manage (capabilities.ts): owner and admins.
    recipients: async () => (await (await db()).select({ id: user.id }).from(user).where(inArray(user.role, ['owner', 'admin']))).map((r) => r.id),
    localeOf: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
    push: async (userId, payload) => {
      const { pushToPerson } = await import('$lib/server/push/person')
      return pushToPerson(userId, payload)
    },
  }
}

/** The bell's release item: the open notice, for whom it concerns (releaseInboxItem). */
export async function releaseInboxSource(userId: string): Promise<InboxSourceItem[]> {
  const { getUserRole } = await import('$lib/server/auth/user-role')
  const { roleCan } = await import('$lib/server/auth/capabilities')
  const [row] = await (await db()).select().from(releaseNotices).where(isNull(releaseNotices.withdrawnAt)).orderBy(desc(releaseNotices.noticedAt)).limit(1)
  if (!row) return []
  const notice: ReleaseNotice = { release: row.release, version: row.version, noticedAt: row.noticedAt.toISOString(), installsAt: row.installsAt?.toISOString() ?? null }
  const { memberUiLocale } = await import('$lib/server/members/language-db')
  const item = releaseInboxItem(notice, {
    appVersion: APP_VERSION,
    now: new Date(),
    canUpdate: roleCan(await getUserRole(userId), 'updates.manage'),
    locale: await memberUiLocale(userId),
  })
  return item ? [item] : []
}

let started = false

export function startReleaseNoticeTicker(): void {
  if (started || building) return
  started = true
  const tick = releaseNoticeTick(liveReleaseNoticeDeps())
  let running = false
  // The same failure every minute (ee not installed or restarting) is logged once, until a tick goes through.
  let lastFailure: string | null = null
  const run = async () => {
    if (running) return
    running = true
    try {
      const r = await tick(new Date())
      lastFailure = null
      if (r) console.info('[release-notice] announced', r)
      if (r?.errors.length) console.error('[release-notice] some pushes failed', { release: r.release, errors: r.errors })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message !== lastFailure) console.error('[release-notice] tick failed', { message })
      lastFailure = message
    } finally {
      running = false
    }
  }
  void run()
  const timer = setInterval(() => void run(), RELEASE_NOTICE_TICK_MS)
  if (typeof timer.unref === 'function') timer.unref()
}

export function liveUpgradeNoticeDeps(): UpgradeNoticeDeps {
  return {
    appVersion: APP_VERSION,
    lastSeen: async () => {
      const { compareVersions } = await import('$lib/changelog')
      const rows = await (await db()).select({ version: upgradeNotices.version }).from(upgradeNotices)
      return rows.map((r) => r.version).sort((a, b) => compareVersions(b, a))[0] ?? null
    },
    hasPeople: async () => (await (await db()).select({ id: user.id }).from(user).limit(1)).length > 0,
    installsReleases: async () => {
      const { EeClient } = await import('$lib/server/ee/client')
      const { managed, source } = await new EeClient().upgrade()
      // The hosting only ever installs published releases, whatever the server was first set up from.
      return managed || source?.kind !== 'dir'
    },
    claim: async ({ version, previous, announced, installedRelease }) => {
      const rows = await (await db())
        .insert(upgradeNotices)
        .values({ version, previousVersion: previous, announced, installedRelease })
        .onConflictDoNothing()
        .returning({ version: upgradeNotices.version })
      return rows.length === 1
    },
    recipients: async () => (await (await db()).select({ id: user.id }).from(user).where(inArray(user.role, ['owner', 'admin']))).map((r) => r.id),
    localeOf: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
    push: async (userId, payload) => {
      const { pushToPerson } = await import('$lib/server/push/person')
      return pushToPerson(userId, payload)
    },
  }
}

/** The bell's upgrade item: the newest announced upgrade, for everyone, for 14 days. */
export async function upgradeInboxSource(userId: string): Promise<InboxSourceItem[]> {
  const [row] = await (await db()).select().from(upgradeNotices).where(eq(upgradeNotices.announced, true)).orderBy(desc(upgradeNotices.noticedAt)).limit(1)
  const { memberUiLocale } = await import('$lib/server/members/language-db')
  const item = upgradeInboxItem(row ? { version: row.version, previousVersion: row.previousVersion, noticedAt: row.noticedAt.toISOString(), installedRelease: row.installedRelease } : null, new Date(), await memberUiLocale(userId))
  return item ? [item] : []
}

let upgradeChecked = false

/** At boot, until ee answered: was this release just installed? Then tell the company. */
export function startUpgradeNotice(): void {
  if (upgradeChecked || building) return
  upgradeChecked = true
  void noticeUpgradeAtBoot(liveUpgradeNoticeDeps(), {
    wait: () => new Promise((r) => setTimeout(r, UPGRADE_NOTICE_RETRY_MS).unref()),
    failed: (err, attempt) => console.error('[upgrade-notice] failed', { attempt, message: err instanceof Error ? err.message : String(err) }),
  })
    .then((r) => {
      if (r) console.info('[upgrade-notice] announced', r)
      if (r?.errors.length) console.error('[upgrade-notice] some pushes failed', { version: r.version, errors: r.errors })
    })
    .catch((err) => {
      console.error('[upgrade-notice] failed', { message: err instanceof Error ? err.message : String(err) })
    })
}
