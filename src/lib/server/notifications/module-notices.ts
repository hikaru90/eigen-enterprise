import type { InboxSourceItem } from './inbox'
import type { ModuleNoticeInput, NotifyResult } from '../../../../contracts/sdk/official/notifications'

/**
 * Bell notices from official modules (wish 82d4a652; contracts/sdk/official/notifications.ts): a
 * module puts an item into one person's notification inbox with `notificationsOf(ctx).notify`. The
 * module's key is its idempotency key (per module and person): the same notice is stored once, and
 * only a newly stored one goes to the person's devices — as a team question does (bell + push; there
 * is no per-module switch). The bell shows the notices of the last NOTICE_DAYS days as kind
 * `module` with the inbox key `module:<moduleId>:<key>`; read marks are the inbox's own.
 */

export const NOTICE_DAYS = 14
export const MAX_KEY_CHARS = 200
export const MAX_TITLE_CHARS = 200
export const MAX_DETAIL_CHARS = 1000

export type ModuleNoticeRow = { moduleId: string; userId: string; key: string; title: string; detail: string; href: string; createdAt: Date }

export type ModuleNoticeDeps = {
  store: {
    /** Stores the notice unless (moduleId, userId, key) is stored; whether it was stored now. */
    add(row: ModuleNoticeRow): Promise<boolean>
    /** The person's notices created at or after `since`. */
    listFor(userId: string, since: Date): Promise<ModuleNoticeRow[]>
  }
  /** A push to the person's devices (nothing when they have none). */
  push(userId: string, payload: { title: string; body: string; url: string; tag: string }): Promise<void>
  now?: () => Date
}

export class ModuleNoticeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModuleNoticeError'
  }
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

function checked(moduleId: string, personId: string, input: ModuleNoticeInput): Omit<ModuleNoticeRow, 'createdAt'> {
  const fail = (why: string) => {
    throw new ModuleNoticeError(`module ${moduleId}: notify: ${why}`)
  }
  if (!moduleId) fail('no module id')
  if (!personId?.trim()) fail('name the person (their user id)')
  const key = input.key?.trim() ?? ''
  if (!key) fail('a notice needs a key (its idempotency key)')
  if (key.length > MAX_KEY_CHARS) fail(`the key is longer than ${MAX_KEY_CHARS} characters`)
  const title = oneLine(input.title ?? '')
  if (!title) fail('a notice needs a title')
  if (title.length > MAX_TITLE_CHARS) fail(`the title is longer than ${MAX_TITLE_CHARS} characters`)
  const detail = oneLine(input.detail ?? '')
  if (detail.length > MAX_DETAIL_CHARS) fail(`the detail is longer than ${MAX_DETAIL_CHARS} characters`)
  // A path in this app only: the bell never links off the server.
  if (typeof input.href !== 'string' || !input.href.startsWith('/') || input.href.startsWith('//') || /[\s\\]/.test(input.href))
    fail(`href must be a path in the app (starting with one "/"), got ${JSON.stringify(input.href)}`)
  return { moduleId, userId: personId, key, title, detail, href: input.href }
}

/** The inbox key of a module's notice (its source `module`). */
export const moduleNoticeKey = (moduleId: string, key: string) => `module:${moduleId}:${key}`

export async function notifyFromModule(d: ModuleNoticeDeps, moduleId: string, personId: string, input: ModuleNoticeInput): Promise<NotifyResult> {
  const row = { ...checked(moduleId, personId, input), createdAt: d.now ? d.now() : new Date() }
  const added = await d.store.add(row)
  if (added) await d.push(row.userId, { title: row.title, body: row.detail, url: row.href, tag: moduleNoticeKey(moduleId, row.key) })
  return { added }
}

/** The bell's items from modules' notices for a person (an inbox source). */
export async function moduleNoticeItems(d: Pick<ModuleNoticeDeps, 'store' | 'now'>, userId: string): Promise<InboxSourceItem[]> {
  const now = d.now ? d.now() : new Date()
  const since = new Date(now.getTime() - NOTICE_DAYS * 86_400_000)
  return (await d.store.listFor(userId, since)).map((n) => ({
    key: moduleNoticeKey(n.moduleId, n.key),
    kind: 'module' as const,
    title: n.title,
    detail: n.detail,
    href: n.href,
    at: n.createdAt.toISOString(),
  }))
}

/** A store in memory (specs). */
export function memoryModuleNoticeStore(): ModuleNoticeDeps['store'] & { rows: ModuleNoticeRow[] } {
  const rows: ModuleNoticeRow[] = []
  return {
    rows,
    async add(row) {
      if (rows.some((r) => r.moduleId === row.moduleId && r.userId === row.userId && r.key === row.key)) return false
      rows.push(row)
      return true
    },
    async listFor(userId, since) {
      return rows.filter((r) => r.userId === userId && r.createdAt >= since)
    },
  }
}
