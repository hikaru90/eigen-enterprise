import type { NavAttentionModule, NavCountModule, ShellAttention } from '$lib/kernel/shell-tools'
import type { CallDto } from '$lib/calls/wire'
import { waitingForMe } from '$lib/calls/waiting'

/**
 * shell.attention (owner, 2026-12-20): the sidebar's numbers and marks for one person. Every figure
 * is read through the module's own registry read tools as the person (so it is exactly what they
 * may see), only while the module is on (a switched-off module is left out, its tools are not run),
 * all modules at once. Counting is structure: states, answers and timestamps the modules store —
 * no words are read.
 *
 * A module whose read throws is logged with its id and reported in `failed`; its figure is left
 * out and the others still count (one broken module never blanks the sidebar).
 */
export type ShellAttentionDeps = {
  now: () => Date
  /** The module is switched on. */
  active: (moduleId: string) => Promise<boolean>
  /** The caller's id (calls are counted from their side). */
  userId: string
  /** The caller is the owner or an admin (Website is theirs). */
  admin: boolean
  /** A registry read tool as the caller. */
  run: <T>(tool: string, input: unknown) => Promise<T>
}

export type ShellAttentionOptions = {
  /** Count Messages too (the tool does; the shell has its own live counter and leaves it out). */
  messages: boolean
}

/** How many of the person's newest calls are looked at for missed ones (calls.list, newest first). */
export const CALLS_LOOKED_AT = 20
/** How far ahead an unanswered invitation counts: calendar.list's longest range. */
export const CALENDAR_DAYS_AHEAD = 62
const DAY_MS = 24 * 60 * 60 * 1000

type Conversation = { unread?: number }

async function messages(d: ShellAttentionDeps): Promise<number> {
  const { conversations } = await d.run<{ conversations: Conversation[] }>('messages.list_channels', {})
  return conversations.reduce((n, c) => n + (c.unread ?? 0), 0)
}

type Mailbox = { disabled: boolean; folders: Record<string, { total: number; unread: number }> }

/** Unread mail in the Inbox folder of every mailbox the person reads (what Email's Inbox shows), disabled ones left out. */
async function email(d: ShellAttentionDeps): Promise<number> {
  const { mailboxes } = await d.run<{ mailboxes: Mailbox[] }>('email.mailbox_list', {})
  return mailboxes.filter((b) => !b.disabled).reduce((n, b) => n + (b.folders.inbox?.unread ?? 0), 0)
}

const LIVE: ReadonlyArray<CallDto['state']> = ['ringing', 'active']

/** Rings for me right now: a live call someone else started, I have not answered, joined or declined, its ring window open. */
export function ringingForMe(call: CallDto, me: string, now: Date): boolean {
  if (!LIVE.includes(call.state) || call.startedBy === me) return false
  const mine = call.participants.find((p) => p.userId === me)
  return mine !== undefined && mine.response === 'none' && !mine.inRoom && mine.joinedAt === null && now.getTime() < Date.parse(call.ringUntil)
}

/** A call someone else started that I never joined nor declined and that is over: Calls' own "Missed" (its history line). */
export function missedByMe(call: CallDto, me: string): boolean {
  if (call.startedBy === me) return false
  const mine = call.participants.find((p) => p.userId === me)
  if (!mine || mine.joinedAt !== null || mine.response === 'declined') return false
  return call.state === 'missed' || call.state === 'ended'
}

/** When I was last in a call: the latest time I joined one, or started one myself; null: never (among these). */
export function lastInACall(calls: readonly CallDto[], me: string): number | null {
  let last: number | null = null
  for (const c of calls) {
    const mine = c.participants.find((p) => p.userId === me)
    const at = [mine?.joinedAt ? Date.parse(mine.joinedAt) : null, c.startedBy === me ? Date.parse(c.startedAt) : null]
    for (const t of at) if (t !== null && (last === null || t > last)) last = t
  }
  return last
}

/**
 * Calls that need me: ringing for me or waiting for me now (Calls' waitingForMe: people are in a
 * meeting I was invited to, I never joined and did not decline), plus calls I missed since I was
 * last in a call and have not seen: `seenAt` is when I last looked at my missed calls (calls.list
 * missed_seen_at, wish 59c52197: opening the Calls page), and a call that was over by then is seen.
 * Each call counts once.
 */
export function callsNeedingMe(calls: readonly CallDto[], me: string, now: Date, seenAt: string | null): number {
  const since = lastInACall(calls, me)
  const seen = (c: CallDto) => seenAt !== null && Date.parse(c.endedAt ?? c.startedAt) <= Date.parse(seenAt)
  return calls.filter(
    (c) =>
      ringingForMe(c, me, now) ||
      waitingForMe(c, me) ||
      (missedByMe(c, me) && !seen(c) && (since === null || Date.parse(c.startedAt) > since)),
  ).length
}

async function calls(d: ShellAttentionDeps): Promise<number> {
  // A Calls release from before the seen mark answers without it: nothing is seen then.
  const { calls: list, missed_seen_at: seenAt } = await d.run<{ calls: CallDto[]; missed_seen_at?: string | null }>('calls.list', { limit: CALLS_LOOKED_AT })
  return callsNeedingMe(list, d.userId, d.now(), seenAt ?? null)
}

/** calendar.list's entry: `event` is set where the person sees the event in full (their own, or invited). */
type Occurrence = { event: { id: string; seriesId: string | null; status: string; myResponse: string | null } | null }

/** Colleagues' invitations without the person's answer (a series once; called-off events left out). */
export function unansweredInvitations(occurrences: readonly Occurrence[]): number {
  const open = new Set<string>()
  for (const o of occurrences) {
    if (o.event && o.event.myResponse === 'needs_action' && o.event.status !== 'cancelled') open.add(o.event.seriesId ?? o.event.id)
  }
  return open.size
}

async function calendar(d: ShellAttentionDeps): Promise<number> {
  const from = d.now()
  const to = new Date(from.getTime() + CALENDAR_DAYS_AHEAD * DAY_MS)
  const [{ occurrences }, { proposals }] = await Promise.all([
    d.run<{ occurrences: Occurrence[] }>('calendar.list', { from: from.toISOString(), to: to.toISOString() }),
    d.run<{ proposals: unknown[] }>('calendar.proposals', {}),
  ])
  return unansweredInvitations(occurrences) + proposals.length
}

type App = { name: string; status: 'healthy' | 'deploying' | 'failed' }
type Certificate = { host: string; state: 'issued' | 'pending' | 'failing' }
type Reason = ShellAttention['attention'][number]['reasons'][number]

/** Website (owner and admins): apps whose deploy failed, certificates that keep failing — ee's and Website's own states. */
async function website(d: ShellAttentionDeps): Promise<Reason[]> {
  const [apps, server] = await Promise.all([
    d.run<{ services: App[] }>('website.app_list', {}),
    d.run<{ managed: true; certificates: Certificate[] } | { managed: false }>('substrate.status', {}),
  ])
  const failedApps = apps.services.filter((s) => s.status === 'failed').map((s): Reason => ({ kind: 'app_failed', subject: s.name }))
  const failingCerts = server.managed
    ? server.certificates.filter((c) => c.state === 'failing').map((c): Reason => ({ kind: 'certificate_failing', subject: c.host }))
    : []
  return [...failedApps, ...failingCerts]
}

type Failed = ShellAttention['failed']

/** One module's read on its own: off → undefined (not run); a throw → logged, in `failed`, undefined. */
async function read<T>(failed: Failed, moduleId: string, on: () => Promise<boolean>, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return (await on()) ? await run() : undefined
  } catch (err) {
    console.error(`[shell] the sidebar's ${moduleId} figure failed (shell.attention)`, err)
    failed.push({ module: moduleId, error: err instanceof Error ? err.message : String(err) })
    return undefined
  }
}

export async function buildShellAttention(d: ShellAttentionDeps, opts: ShellAttentionOptions): Promise<ShellAttention> {
  const failed: Failed = []
  const on = (moduleId: string) => () => d.active(moduleId)
  const never = async () => false
  const [m, e, c, k, w] = await Promise.all([
    read(failed, 'messages', opts.messages ? on('messages') : never, () => messages(d)),
    read(failed, 'email', on('email'), () => email(d)),
    read(failed, 'calls', on('calls'), () => calls(d)),
    read(failed, 'calendar', on('calendar'), () => calendar(d)),
    // Website's reads are the owner's and admins' (website.app_list, substrate.status): a member has no mark.
    read(failed, 'website', d.admin ? on('website') : never, () => website(d)),
  ])
  const counted: Array<[NavCountModule, number | undefined]> = [
    ['messages', m],
    ['email', e],
    ['calls', c],
    ['calendar', k],
  ]
  const marks: Array<[NavAttentionModule, Reason[] | undefined]> = [['website', w]]
  return {
    counts: counted.flatMap(([module, count]) => (count === undefined ? [] : [{ module, count }])),
    attention: marks.flatMap(([module, reasons]) => (reasons && reasons.length > 0 ? [{ module, reasons }] : [])),
    failed,
  }
}

/** Nothing for someone who is no person of the company (a co-worker, a removed user): no counts, no marks. */
export const NO_ATTENTION: ShellAttention = { counts: [], attention: [], failed: [] }
