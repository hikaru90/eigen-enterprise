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
 * reminder) and a new platform release for the owner/admins (`releases`, kind
 * release) are their own lists for the same reason. The person's daily recap (kind recap, wish
 * b91e73fa) is one of `items`: the bell lists every item the same way. A hung slot ee's watchdog
 * restarted (kind server, owner only) is its own list `serverAlerts` (substrate/watchdog-notice.ts),
 * and so is a critical security finding (`securityAlerts`, kind security, owner and admins).
 */

export type InboxKind = 'reminder' | 'question' | 'task' | 'task_update' | 'coworker' | 'mention' | 'release' | 'recap' | 'server' | 'security'

export type InboxItem = {
  key: string
  kind: InboxKind
  title: string
  detail: string
  href: string
  at: string
  unread: boolean
}

export type MentionItem = InboxItem & { kind: 'mention' }
export type ReminderItem = InboxItem & { kind: 'reminder' }
export type ReleaseItem = InboxItem & { kind: 'release' }
export type ServerItem = InboxItem & { kind: 'server' }
export type SecurityItem = InboxItem & { kind: 'security' }
export type OtherItem = InboxItem & { kind: Exclude<InboxKind, 'mention' | 'reminder' | 'release' | 'server' | 'security'> }
export type Inbox = { items: OtherItem[]; mentions: MentionItem[]; reminders: ReminderItem[]; releases: ReleaseItem[]; serverAlerts: ServerItem[]; securityAlerts: SecurityItem[]; unread: number }

const isMention = (i: InboxItem): i is MentionItem => i.kind === 'mention'
const isReminder = (i: InboxItem): i is ReminderItem => i.kind === 'reminder'
const isRelease = (i: InboxItem): i is ReleaseItem => i.kind === 'release'
const isServer = (i: InboxItem): i is ServerItem => i.kind === 'server'
const isSecurity = (i: InboxItem): i is SecurityItem => i.kind === 'security'
const isOther = (i: InboxItem): i is OtherItem => !isMention(i) && !isReminder(i) && !isRelease(i) && !isServer(i) && !isSecurity(i)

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
    unread: items.filter((i) => i.unread).length,
  }
}

/** Marks items read; only keys of the person's own current inbox count, anything else fails loud. */
export async function markInboxRead(d: InboxDeps, userId: string, keys: string[]): Promise<Inbox> {
  const wanted = [...new Set(keys)]
  if (wanted.length === 0) throw new InboxError('Name at least one item key (from notifications.inbox).')
  const current = new Set((await d.sources(userId)).map((i) => i.key))
  const unknown = wanted.filter((k) => !current.has(k))
  if (unknown.length) throw new InboxError(`Not in your inbox: ${unknown.join(', ')} (keys come from notifications.inbox).`)
  await d.reads.markRead(userId, wanted, d.now ? d.now() : new Date())
  return loadInbox(d, userId)
}

export class InboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InboxError'
  }
}
