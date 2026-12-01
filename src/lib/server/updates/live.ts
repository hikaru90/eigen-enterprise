import { building } from '$app/environment'
import { desc, inArray } from 'drizzle-orm'
import { APP_VERSION } from '$lib/app-version'
import { user } from '$lib/server/db/auth.schema'
import { releaseNotices } from '$lib/server/db/release-notices.schema'
import { noticeNewRelease, releaseInboxItem, type ReleaseNotice, type ReleaseNoticeDeps } from './release-notice'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'

/** ee looks a release up on the release source (GitHub): once an hour is plenty. */
export const RELEASE_NOTICE_TICK_MS = 60 * 60 * 1000

async function db() {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  return createScopedDrizzle(appSql)
}

export function liveReleaseNoticeDeps(): ReleaseNoticeDeps {
  return {
    // The same read as Settings → Updates and kernel.release_status: null on a managed box or while an update runs.
    latest: async () => {
      const { liveOperationsPort } = await import('$lib/server/settings/operations')
      const status = await liveOperationsPort.releaseStatus()
      if (status.latestError) throw new Error(`the newest release could not be looked up: ${status.latestError}`)
      return status.latest
    },
    claim: async (release, version) => {
      const rows = await (await db()).insert(releaseNotices).values({ release, version }).onConflictDoNothing().returning({ release: releaseNotices.release })
      return rows.length === 1
    },
    // updates.manage (capabilities.ts): owner and admins.
    recipients: async () => (await (await db()).select({ id: user.id }).from(user).where(inArray(user.role, ['owner', 'admin']))).map((r) => r.id),
    push: async (userId, payload) => {
      const { pushToPerson } = await import('$lib/server/push/person')
      return pushToPerson(userId, payload)
    },
  }
}

/** The bell's release item for a person who may update the server (none for anyone else). */
export async function releaseInboxSource(userId: string): Promise<InboxSourceItem[]> {
  const { getUserRole } = await import('$lib/server/auth/user-role')
  const { roleCan } = await import('$lib/server/auth/capabilities')
  if (!roleCan(await getUserRole(userId), 'updates.manage')) return []
  const [row] = await (await db()).select().from(releaseNotices).orderBy(desc(releaseNotices.noticedAt)).limit(1)
  const notice: ReleaseNotice | null = row ? { release: row.release, version: row.version, noticedAt: row.noticedAt.toISOString() } : null
  const item = releaseInboxItem(notice, APP_VERSION)
  return item ? [item] : []
}

let started = false

export function startReleaseNoticeTicker(): void {
  if (started || building) return
  started = true
  const deps = liveReleaseNoticeDeps()
  const run = () => {
    void noticeNewRelease(deps)
      .then((r) => {
        if (r) console.info('[release-notice] announced', r)
        if (r?.errors.length) console.error('[release-notice] some pushes failed', { release: r.release, errors: r.errors })
      })
      .catch((err) => {
        console.error('[release-notice] tick failed', { message: err instanceof Error ? err.message : String(err) })
      })
  }
  run()
  const timer = setInterval(run, RELEASE_NOTICE_TICK_MS)
  if (typeof timer.unref === 'function') timer.unref()
}
