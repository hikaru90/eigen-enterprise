import { and, desc, eq, gte, inArray, max } from 'drizzle-orm'
import { building } from '$app/environment'
import { companyDb } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { cloudNotices } from '$lib/server/db/cloud-notices.schema'
import { readDomainsConfig } from '$lib/server/domains/config'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'
import { cloudNoticeItems, PULL_MS, pullCloudNotices, type CloudNoticeDeps, type CloudNoticeRow, type PullState } from './pull'

/** The live store (cloud_notices, migration 0307): company-level, so the pooled handle outside a request. */
const store: CloudNoticeDeps['store'] = {
  async newest() {
    const [row] = await companyDb().select({ at: max(cloudNotices.createdAt) }).from(cloudNotices)
    return row?.at ?? null
  },
  async add(rows) {
    if (rows.length === 0) return []
    const ids = await companyDb()
      .insert(cloudNotices)
      .values(rows.map((r) => ({ ...r })))
      .onConflictDoNothing({ target: cloudNotices.cloudId })
      .returning({ cloudId: cloudNotices.cloudId })
    const stored = new Set(ids.map((r) => r.cloudId))
    return rows.filter((r) => stored.has(r.cloudId))
  },
  async since(since) {
    const rows = await companyDb().select().from(cloudNotices).where(gte(cloudNotices.createdAt, since)).orderBy(desc(cloudNotices.createdAt)).limit(200)
    return rows.map(rowOf)
  },
  async get(cloudId) {
    const [row] = await companyDb().select().from(cloudNotices).where(eq(cloudNotices.cloudId, cloudId)).limit(1)
    return row ? rowOf(row) : null
  },
}

const rowOf = (r: typeof cloudNotices.$inferSelect): CloudNoticeRow => ({ cloudId: r.cloudId, tone: r.tone, title: r.title, detail: r.detail, href: r.href, createdAt: r.createdAt })

export function liveCloudNoticeDeps(): CloudNoticeDeps {
  return {
    config: () => readDomainsConfig(process.env),
    fetch: (input, init) => fetch(input, init),
    store,
    recipients: async () =>
      (await authDb.select({ id: user.id }).from(user).where(and(inArray(user.role, ['owner', 'admin']), eq(user.kind, 'human'), eq(user.accountKind, 'production')))).map((r) => r.id),
    push: async (userId, payload) => {
      const { pushToPerson } = await import('$lib/server/push/person')
      await pushToPerson(userId, payload)
    },
  }
}

/** The owner and admins see Cloud's notices (the bell's `cloudNotices`); everyone else none. */
export async function canSeeCloudNotices(userId: string): Promise<boolean> {
  const { getUserRole } = await import('$lib/server/auth/user-role')
  const role = await getUserRole(userId)
  return role === 'owner' || role === 'admin'
}

/** The bell's cloud items (an inbox source). */
export async function cloudInboxSource(userId: string): Promise<InboxSourceItem[]> {
  if (!(await canSeeCloudNotices(userId))) return []
  return cloudNoticeItems({ store })
}

/** The Cloud link behind a notice, for the owner and admins; null when there is no such notice. */
export async function cloudNoticeTarget(userId: string, cloudId: string): Promise<string | null> {
  if (!(await canSeeCloudNotices(userId))) return null
  return (await store.get(cloudId))?.href ?? null
}

let started = false

/**
 * Every PULL_MS while EE_DOMAINS_* are set (a hosted server); a server that is not the operator's is told so and
 * asks again only after 6 hours. A failed pull is logged once per distinct reason and tried again next time.
 */
export function startCloudNoticeTicker(): void {
  if (started || building) return
  started = true
  const deps = liveCloudNoticeDeps()
  const state: PullState = { waitUntil: null }
  let lastError: string | null = null
  const run = () => {
    void pullCloudNotices(deps, state)
      .then((r) => {
        lastError = null
        if (r.status === 'pulled' && r.added > 0) console.info('[cloud-notices] new notices', { added: r.added, pushErrors: r.pushErrors })
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err)
        if (message !== lastError) console.error('[cloud-notices] pull failed (tried again every minute)', { message })
        lastError = message
      })
  }
  run()
  const timer = setInterval(run, PULL_MS)
  if (typeof timer.unref === 'function') timer.unref()
}
