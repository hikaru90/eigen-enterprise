import { z } from 'zod'
import type { DomainsConfig } from '$lib/server/domains/config'
import type { InboxSourceItem } from '$lib/server/notifications/inbox'

/**
 * Operator notices (Contract C): eigenEnterprise Cloud tells its operator what happens in the fleet (a new customer,
 * an upgrade, a checkout, a submitted module; anything breaking). The operator's own server pulls them, Cloud never
 * connects in: every PULL_MS, GET <EE_DOMAINS_API_BASE>/api/ops/v1/notices?after=<newest stored createdAt> with the
 * per-box EE_DOMAINS_TOKEN, as the plan API is asked. Every other hosted server is answered 404 not_operator and asks
 * again only after NOT_OPERATOR_WAIT_MS. New notices go into cloud_notices (Cloud's id unique), into the bell of the
 * owner and admins for NOTICE_DAYS (kind cloud, `problem` marked urgent) and to their devices.
 */

export const PULL_MS = 60_000
export const NOT_OPERATOR_WAIT_MS = 6 * 60 * 60_000
export const NOTICE_DAYS = 14
/** Older notices (a first pull's backlog, a long outage) go into the bell without a push. */
export const PUSH_WITHIN_MS = 24 * 60 * 60_000
export const NOTICES_PATH = '/api/ops/v1/notices'

export const cloudNoticeSchema = z
  .object({
    id: z.uuid(),
    tone: z.enum(['good', 'problem']),
    title: z.string().trim().min(1).max(300),
    detail: z.string().max(4000),
    href: z.url({ protocol: /^https$/ }),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .strict()
export type CloudNotice = z.infer<typeof cloudNoticeSchema>

const answerSchema = z.object({ notices: z.array(cloudNoticeSchema).max(100) }).strict()
const refusalSchema = z.object({ error: z.string() })

export type CloudNoticeRow = { cloudId: string; tone: 'good' | 'problem'; title: string; detail: string; href: string; createdAt: Date }

export type CloudNoticeDeps = {
  config: () => DomainsConfig | null
  fetch: typeof fetch
  store: {
    /** The newest stored notice's Cloud createdAt; null when none is stored. */
    newest(): Promise<Date | null>
    /** Stores the ones not stored yet (by Cloud id); returns those it stored now. */
    add(rows: CloudNoticeRow[]): Promise<CloudNoticeRow[]>
    /** The notices created at or after `since`, newest first. */
    since(since: Date): Promise<CloudNoticeRow[]>
    get(cloudId: string): Promise<CloudNoticeRow | null>
  }
  /** The owner and the admins (people, not co-workers). */
  recipients(): Promise<string[]>
  push(userId: string, payload: { title: string; body: string; url: string; tag: string }): Promise<void>
  now?: () => Date
}

export type PullState = { waitUntil: number | null }

export type PullResult =
  | { status: 'off' }
  | { status: 'waiting'; until: string }
  | { status: 'not_operator'; until: string }
  | { status: 'pulled'; added: number; pushErrors: string[] }

/** The bell's key and the in-app link of a notice (the link opens Cloud's href: src/routes/notices/cloud/[id]). */
export const cloudNoticeKey = (cloudId: string) => `cloud:${cloudId}`
export const cloudNoticeHref = (cloudId: string) => `/notices/cloud/${cloudId}`

/** One pull. Throws on a failed or malformed answer (the ticker logs it and tries again next time). */
export async function pullCloudNotices(d: CloudNoticeDeps, state: PullState): Promise<PullResult> {
  const config = d.config()
  if (!config) return { status: 'off' }
  const now = d.now ? d.now() : new Date()
  if (state.waitUntil !== null && now.getTime() < state.waitUntil) return { status: 'waiting', until: new Date(state.waitUntil).toISOString() }
  state.waitUntil = null
  // A millisecond before the newest: notices sharing its moment are asked again (and stored once), never skipped.
  const newest = await d.store.newest()
  const after = newest ? new Date(newest.getTime() - 1).toISOString() : ''
  const res = await d.fetch(`${config.apiBase}${NOTICES_PATH}?after=${encodeURIComponent(after)}`, {
    headers: { authorization: `Bearer ${config.token}` },
    signal: AbortSignal.timeout(15_000),
  })
  const body: unknown = await res.json().catch(() => null)
  if (res.status === 404 && refusalSchema.safeParse(body).data?.error === 'not_operator') {
    state.waitUntil = now.getTime() + NOT_OPERATOR_WAIT_MS
    return { status: 'not_operator', until: new Date(state.waitUntil).toISOString() }
  }
  if (!res.ok) throw new Error(`eigenEnterprise Cloud answered ${NOTICES_PATH} with ${res.status}`)
  const parsed = answerSchema.safeParse(body)
  if (!parsed.success) throw new Error(`eigenEnterprise Cloud answered ${NOTICES_PATH} with something that is not a notice list: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`)
  const added = await d.store.add(
    parsed.data.notices.map((n) => ({ cloudId: n.id, tone: n.tone, title: n.title, detail: n.detail, href: n.href, createdAt: new Date(n.createdAt) })),
  )
  const fresh = added.filter((n) => now.getTime() - n.createdAt.getTime() <= PUSH_WITHIN_MS)
  const pushErrors: string[] = []
  if (fresh.length) {
    const people = await d.recipients()
    for (const n of fresh) {
      for (const userId of people) {
        try {
          await d.push(userId, { title: n.title, body: n.detail, url: cloudNoticeHref(n.cloudId), tag: cloudNoticeKey(n.cloudId) })
        } catch (err) {
          pushErrors.push(`${userId}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    }
  }
  return { status: 'pulled', added: added.length, pushErrors }
}

/** The bell's cloud items for the owner and admins: the notices of the last NOTICE_DAYS. */
export async function cloudNoticeItems(d: Pick<CloudNoticeDeps, 'store' | 'now'>): Promise<InboxSourceItem[]> {
  const now = d.now ? d.now() : new Date()
  const rows = await d.store.since(new Date(now.getTime() - NOTICE_DAYS * 86_400_000))
  return rows.map((n) => ({
    key: cloudNoticeKey(n.cloudId),
    kind: 'cloud' as const,
    title: n.title,
    detail: n.detail,
    href: cloudNoticeHref(n.cloudId),
    at: n.createdAt.toISOString(),
    urgent: n.tone === 'problem',
  }))
}

/** A store in memory (specs). */
export function memoryCloudNoticeStore(): CloudNoticeDeps['store'] & { rows: CloudNoticeRow[] } {
  const rows: CloudNoticeRow[] = []
  return {
    rows,
    async newest() {
      return rows.reduce<Date | null>((max, r) => (max === null || r.createdAt > max ? r.createdAt : max), null)
    },
    async add(next) {
      const out = next.filter((n) => !rows.some((r) => r.cloudId === n.cloudId))
      rows.push(...out)
      return out
    },
    async since(since) {
      return rows.filter((r) => r.createdAt >= since).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    },
    async get(cloudId) {
      return rows.find((r) => r.cloudId === cloudId) ?? null
    },
  }
}
