import type { Inbox, InboxSection } from '$lib/dashboard/inbox'
import { m } from '$lib/paraglide/messages.js'
import { KernelError } from '$lib/kernel/errors'
import { errorReport } from '$lib/server/errors/report'
import { SECURITY_HREF, type SecurityView } from '$lib/security/types'

/**
 * dashboard.inbox (wish 57d4249f): the dashboard's sections, each read through the module's own
 * registry read tools as the person (so it sees exactly what they may see), and only while the
 * module is active (a switched-off module is null and its tools are not run).
 */
export type InboxDeps = {
  now: () => Date
  active: (moduleId: string) => Promise<boolean>
  /** The caller is the owner or an admin (the Security section is theirs). */
  admin: boolean
  run: <T>(tool: string, input: unknown) => Promise<T>
}

/** How many items a section lists; its page holds the rest. */
const NEWEST = 3
/** "Recently" for co-workers' work, call recaps and Drive files. */
const RECENT_MS = 7 * 24 * 60 * 60 * 1000
/** Co-workers whose runs are read (the list is small; this keeps the read bounded). */
const MAX_COWORKERS = 12

const byNewest = <T extends { at: string | null }>(a: T, b: T) => (b.at ?? '').localeCompare(a.at ?? '')

type Conversation = { id: string; title: string; unread?: number }
type Message = { authorName: string; body: string; createdAt: string; deleted: boolean }

async function messages(d: InboxDeps): Promise<Inbox['messages']> {
  const { conversations } = await d.run<{ conversations: Conversation[] }>('messages.list_channels', {})
  const unread = conversations.filter((c) => (c.unread ?? 0) > 0)
  const rows = await Promise.all(
    unread.map(async (c) => {
      const page = await d.run<{ messages: Message[] }>('messages.read', { conversation_id: c.id, limit: 1 })
      const last = page.messages.at(-1)
      return {
        conversationId: c.id,
        title: c.title,
        unread: c.unread ?? 0,
        author: last?.authorName ?? null,
        text: last && !last.deleted ? last.body : null,
        at: last?.createdAt ?? null,
        href: `/messages?c=${c.id}`,
      }
    }),
  )
  return { unread: unread.reduce((n, c) => n + (c.unread ?? 0), 0), conversations: rows.sort(byNewest).slice(0, NEWEST) }
}

type Coworker = { id: string; name: string; enabled: boolean }
type Run = { id: string; triggerKind: string; status: string; endedAt: string | null; threadUrl: string | null; taskUrl: string | null }

async function coworkers(d: InboxDeps): Promise<Inbox['coworkers']> {
  const since = d.now().getTime() - RECENT_MS
  const { coworkers: list } = await d.run<{ coworkers: Coworker[] }>('coworkers.list', {})
  const perCoworker = await Promise.all(
    list.slice(0, MAX_COWORKERS).map(async (c) => {
      const { runs } = await d.run<{ runs: Run[] }>('coworkers.runs', { user_id: c.id, limit: 10 })
      return runs
        .filter((r) => r.status === 'done' && r.endedAt !== null && new Date(r.endedAt).getTime() >= since)
        .map((r) => ({
          runId: r.id,
          coworkerId: c.id,
          coworkerName: c.name,
          trigger: r.triggerKind,
          status: r.status,
          at: r.endedAt,
          href: r.threadUrl ?? r.taskUrl ?? `/settings/org/${c.id}`,
        }))
    }),
  )
  return { work: perCoworker.flat().sort(byNewest).slice(0, NEWEST + 2) }
}

/** calls.list's person in a call: joinedAt is null for someone invited who never came in. */
type CallPerson = { name: string; guest: boolean; joinedAt: string | null }
type Call = { id: string; title: string; state: string; scheduledStart: string | null; startedAt: string; endedAt: string | null; participants: CallPerson[] }
const LIVE = ['ringing', 'active']

async function calls(d: InboxDeps): Promise<Inbox['calls']> {
  const now = d.now().getTime()
  // topics: each kept recap's one sentence on what the call was about (calls 1.13); a recap kept before it has none.
  const { calls: list, summaries, topics } = await d.run<{ calls: Call[]; summaries?: Record<string, string | null>; topics?: Record<string, string> }>('calls.list', { limit: 50 })
  const upcoming = list
    .filter((c) => LIVE.includes(c.state) || (c.state === 'scheduled' && c.scheduledStart !== null && new Date(c.scheduledStart).getTime() >= now - 60 * 60 * 1000))
    .map((c) => ({ callId: c.id, title: c.title, state: c.state, at: c.state === 'scheduled' ? c.scheduledStart : c.startedAt, href: `/calls/${c.id}` }))
    // Live first, then the soonest scheduled.
    .sort((a, b) => Number(LIVE.includes(b.state)) - Number(LIVE.includes(a.state)) || (a.at ?? '').localeCompare(b.at ?? ''))
  // A recent call with a recap (owner 2026-12-21): the dashboard shows who was in it, when, and the recap's one-line
  // topic — never the recap itself (the text stays in the tool's output for the CLI and the agent).
  const recaps = list.flatMap((c) => {
    const recap = summaries?.[c.id]
    if (!recap || !c.endedAt || new Date(c.endedAt).getTime() < now - RECENT_MS) return []
    const people = c.participants.filter((p) => p.joinedAt !== null).map((p) => ({ name: p.name, guest: p.guest }))
    return [{ callId: c.id, title: c.title, recap, startedAt: c.startedAt, at: c.endedAt, people, topic: topics?.[c.id] ?? null, href: `/calls/${c.id}` }]
  })
  return { upcoming: upcoming.slice(0, NEWEST), recaps: recaps.sort(byNewest).slice(0, NEWEST) }
}

/** calendar.list's entry; a colleague's event (shown read-only in the calendar) has `event: null` and is not the person's day. */
type Occurrence = { key: string; title: string; start: string; end: string; allDay: boolean; ownerName: string; event?: unknown }

async function today(d: InboxDeps): Promise<Inbox['today']> {
  // The day in UTC, like calendar.list's own default range.
  const from = new Date(d.now())
  from.setUTCHours(0, 0, 0, 0)
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000)
  const date = from.toISOString().slice(0, 10)
  const { occurrences } = await d.run<{ occurrences: Occurrence[] }>('calendar.list', { from: from.toISOString(), to: to.toISOString() })
  return {
    date,
    events: occurrences.filter((o) => o.event !== null).map((o) => ({ key: o.key, title: o.title, at: o.start, end: o.end, allDay: o.allDay, ownerName: o.ownerName, href: `/m/calendar?date=${date}` })),
  }
}

type Mailbox = { id: string; disabled: boolean; folders: Record<string, { total: number; unread: number }> }
/** email.mail_list's sender: the stored address (modules/email/inbox/store.ts MailPerson). */
type MailPerson = { name: string | null; address: string }
type Mail = { id: string; from: MailPerson; subject: string; receivedAt: string }

/** The sender as the dashboard shows it: the name, or the address when the mail carries none. */
const sender = (p: MailPerson) => p.name || p.address

async function email(d: InboxDeps): Promise<Inbox['email']> {
  const { mailboxes } = await d.run<{ mailboxes: Mailbox[] }>('email.mailbox_list', {})
  const withUnread = mailboxes.filter((b) => !b.disabled && (b.folders.inbox?.unread ?? 0) > 0)
  const lists = await Promise.all(
    withUnread.map(async (b) => {
      const { messages: mail } = await d.run<{ messages: Mail[] }>('email.mail_list', { mailboxId: b.id, folder: 'inbox', filter: 'unread', sort: 'newest' })
      return mail.slice(0, NEWEST).map((m) => ({ messageId: m.id, from: sender(m.from), subject: m.subject, at: m.receivedAt, href: `/m/email/inbox?box=${b.id}&m=${m.id}` }))
    }),
  )
  return { unread: withUnread.reduce((n, b) => n + b.folders.inbox.unread, 0), newest: lists.flat().sort(byNewest).slice(0, NEWEST) }
}

type DriveItem = { type: 'file' | 'folder'; id: string; name: string; updatedAt: string | Date; trashedAt: string | null }

async function drive(d: InboxDeps): Promise<Inbox['drive']> {
  const since = d.now().getTime() - RECENT_MS
  const [mine, shared] = await Promise.all([
    d.run<{ items: DriveItem[] }>('drive.list', {}),
    d.run<{ items: DriveItem[] }>('drive.shared_with_me', {}),
  ])
  const seen = new Set<string>()
  const files = [...mine.items, ...shared.items]
    .filter((i) => i.type === 'file' && i.trashedAt === null && new Date(i.updatedAt).getTime() >= since)
    .filter((i) => !seen.has(i.id) && seen.add(i.id))
    .map((i) => ({ fileId: i.id, name: i.name, at: new Date(i.updatedAt).toISOString(), href: `/drive/file/${i.id}` }))
    .sort(byNewest)
  return { added: files.length, newest: files.slice(0, NEWEST) }
}

async function recap(d: InboxDeps): Promise<Inbox['recap']> {
  return d.run<NonNullable<Inbox['recap']>>('recap.latest', {})
}

async function security(d: InboxDeps): Promise<Inbox['security']> {
  const { counts, lastCheckedAt } = await d.run<SecurityView>('security.status', {})
  return { critical: counts.critical, attention: counts.attention, unknown: counts.unknown, checkedAt: lastCheckedAt, href: SECURITY_HREF }
}

type Failed = Inbox['failed']

/**
 * One section on its own: a switched-off module is null (its tools are not run); a read that throws
 * is logged and reported in `failed` (its card shows the error), so the other sections still load.
 */
async function section<T>(
  failed: Failed,
  id: InboxSection,
  on: () => Promise<boolean>,
  read: () => Promise<T>,
): Promise<T | null> {
  try {
    return (await on()) ? await read() : null
  } catch (err) {
    console.error(`[dashboard] inbox section ${id} failed`, err)
    failed.push({
      section: id,
      ...errorReport(err, {
        attempted: `Loading the ${id} section of the dashboard`,
        tool: 'dashboard.inbox',
        input: {},
        plain: (e) => (e instanceof KernelError ? e.message : m.dashboard_section_load_failed()),
        nextSteps: [`The ${id} read in src/lib/server/dashboard/inbox.ts (buildInbox) threw; the cause below names the module tool that failed.`],
      }),
    })
    return null
  }
}

export async function buildInbox(d: InboxDeps): Promise<Inbox> {
  const failed: Failed = []
  const mod = (moduleId: string) => () => d.active(moduleId)
  const [m, w, c, t, e, f, r, s] = await Promise.all([
    section(failed, 'messages', mod('messages'), () => messages(d)),
    section(failed, 'coworkers', mod('coworkers'), () => coworkers(d)),
    section(failed, 'calls', mod('calls'), () => calls(d)),
    section(failed, 'today', mod('calendar'), () => today(d)),
    section(failed, 'email', mod('email'), () => email(d)),
    section(failed, 'drive', mod('drive'), () => drive(d)),
    section(failed, 'recap', mod('recap'), () => recap(d)),
    section(failed, 'security', async () => d.admin, () => security(d)),
  ])
  return { messages: m, coworkers: w, calls: c, today: t, email: e, drive: f, recap: r, security: s, failed }
}
