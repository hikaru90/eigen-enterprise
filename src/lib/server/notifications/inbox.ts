/**
 * The notification inbox (wishes f3fc516e, 3c1481b9): one list of what needs
 * the person, for the top bar's bell, the CLI and the agent
 * (notifications.inbox) — the team questions asked of them and not answered
 * yet, the tasks given to them and news on the tasks they gave out, and their
 * AI co-workers' "Needs you" results. Each source keeps its own meaning (a
 * question leaves when answered, a task when done, a co-worker row when
 * acknowledged); the inbox only adds "read": the person saw the item in the
 * bell (notification_reads, migration 0192). An item's key carries the moment
 * it changed, so news on a task is unread again.
 *
 * Mentions of the person in Messages (channel messages, thread replies —
 * message_mentions, 0205) come as their own list `mentions` (kind mention):
 * the tool's `items` keep their kinds, so the contract only grows. Both count
 * in `unread` and mark read the same way. Due reminders (`reminders`, kind
 * reminder) and a new platform release (`releases`, kind release: for the owner and admins one
 * to install, for everyone on a hosted server the planned update) are their own lists for the same reason. The person's daily recap (kind recap, wish
 * b91e73fa) and calendar invitations received by mail (kind calendar_invite) are in `items`: the
 * bell lists every item the same way. A hung slot ee's watchdog restarted (kind server, owner only)
 * is its own list `serverAlerts` (substrate/watchdog-notice.ts), and so is a critical security
 * finding (`securityAlerts`, kind security, owner and admins). New unread mail in the Inbox of a mailbox
 * the person reads (kind mail, wish 30d8194f) is in `items`, and so are the notices official modules put
 * into the person's inbox (kind module, key `module:<moduleId>:<key>`, wish 82d4a652; module-notices.ts).
 * On the operator's own server, eigenEnterprise Cloud's notices about the fleet are their own list
 * `cloudNotices` (kind cloud, owner and admins; `urgent` when something broke; cloud-notices/pull.ts).
 */

export type InboxKind = 'reminder' | 'question' | 'task' | 'task_update' | 'coworker' | 'mention' | 'release' | 'recap' | 'server' | 'calendar_invite' | 'security' | 'mail' | 'module' | 'update' | 'cloud'

/** What each kind's keys start with: `<source>:<id>` (a task and news on it share `task`). A new kind must be added here to compile. */
const KEY_SOURCE: Record<InboxKind, string> = {
  reminder: 'reminder',
  question: 'question',
  task: 'task',
  task_update: 'task',
  coworker: 'coworker',
  mention: 'mention',
  release: 'release',
  recap: 'recap',
  server: 'server',
  calendar_invite: 'calendar_invite',
  security: 'security',
  mail: 'mail',
  module: 'module',
  update: 'update',
  cloud: 'cloud',
}
const KEY_SOURCES: ReadonlySet<string> = new Set(Object.values(KEY_SOURCE))

/** Shaped like a key the inbox gives out (its source and an id). */
function isInboxKey(key: string): boolean {
  const colon = key.indexOf(':')
  return colon > 0 && colon < key.length - 1 && KEY_SOURCES.has(key.slice(0, colon))
}

export type InboxItem = {
  key: string
  kind: InboxKind
  title: string
  detail: string
  href: string
  at: string
  unread: boolean
  /** Only operator notices from eigenEnterprise Cloud (kind cloud) carry it: true = something broke. */
  urgent?: boolean
}

export type MentionItem = InboxItem & { kind: 'mention' }
export type ReminderItem = InboxItem & { kind: 'reminder' }
export type ReleaseItem = InboxItem & { kind: 'release' }
export type ServerItem = InboxItem & { kind: 'server' }
export type SecurityItem = InboxItem & { kind: 'security' }
export type CloudItem = InboxItem & { kind: 'cloud'; urgent: boolean }
export type OtherItem = InboxItem & { kind: Exclude<InboxKind, 'mention' | 'reminder' | 'release' | 'server' | 'security' | 'cloud'> }
export type Inbox = { items: OtherItem[]; mentions: MentionItem[]; reminders: ReminderItem[]; releases: ReleaseItem[]; serverAlerts: ServerItem[]; securityAlerts: SecurityItem[]; cloudNotices: CloudItem[]; unread: number }

const isMention = (i: InboxItem): i is MentionItem => i.kind === 'mention'
const isReminder = (i: InboxItem): i is ReminderItem => i.kind === 'reminder'
const isRelease = (i: InboxItem): i is ReleaseItem => i.kind === 'release'
const isServer = (i: InboxItem): i is ServerItem => i.kind === 'server'
const isSecurity = (i: InboxItem): i is SecurityItem => i.kind === 'security'
const isCloud = (i: InboxItem): i is CloudItem => i.kind === 'cloud'
const isOther = (i: InboxItem): i is OtherItem => !isMention(i) && !isReminder(i) && !isRelease(i) && !isServer(i) && !isSecurity(i) && !isCloud(i)

export type InboxSourceItem = Omit<InboxItem, 'unread'>

export type InboxDeps = {
  /** The person's items from every source, in any order. */
  sources: (userId: string) => Promise<InboxSourceItem[]>
  reads: {
    /** Of `keys`, the ones the person has read. */
    readKeys(userId: string, keys: string[]): Promise<Set<string>>
    markRead(userId: string, keys: string[], at: Date): Promise<void>
  }
  now?: () => Date
}

export async function loadInbox(d: InboxDeps, userId: string): Promise<Inbox> {
  const raw = await d.sources(userId)
  const read = raw.length ? await d.reads.readKeys(userId, raw.map((i) => i.key)) : new Set<string>()
  const items = raw
    .map((i) => ({ ...i, unread: !read.has(i.key) }))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key.localeCompare(b.key)))
  return {
    items: items.filter(isOther),
    mentions: items.filter(isMention),
    reminders: items.filter(isReminder),
    releases: items.filter(isRelease),
    serverAlerts: items.filter(isServer),
    securityAlerts: items.filter(isSecurity),
    cloudNotices: items.filter(isCloud).map((i) => ({ ...i, urgent: i.urgent === true })),
    unread: items.filter((i) => i.unread).length,
  }
}

/** The inbox after marking; `gone` = the keys that are not in it (any more), for which nothing was marked. */
export type MarkedInbox = Inbox & { gone: string[] }

/**
 * Marks items read. An item can leave between the list and the mark (answered in another tab, closed
 * by its asker, a task's key moved on with its news): there is nothing left to mark, so the rest is
 * marked and the key is named in `gone`. Only keys of the person's own current inbox are ever
 * stored; something that is no inbox key at all fails loud.
 */
export async function markInboxRead(d: InboxDeps, userId: string, keys: string[]): Promise<MarkedInbox> {
  const wanted = [...new Set(keys)]
  if (wanted.length === 0) throw new InboxError('Name at least one item key (from notifications.inbox).')
  const bad = wanted.filter((k) => !isInboxKey(k))
  if (bad.length) throw new InboxError(`Not an inbox key: ${bad.join(', ')} (keys come from notifications.inbox).`)
  const current = new Set((await d.sources(userId)).map((i) => i.key))
  const here = wanted.filter((k) => current.has(k))
  if (here.length) await d.reads.markRead(userId, here, d.now ? d.now() : new Date())
  return { ...(await loadInbox(d, userId)), gone: wanted.filter((k) => !current.has(k)) }
}

export class InboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InboxError'
  }
}
