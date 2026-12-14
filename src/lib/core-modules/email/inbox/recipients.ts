import type { PrivacyView } from '$lib/server/privacy/rule'
import type { InboxDeps } from './service'
import { KernelError } from '$lib/kernel/errors'
import type { MailPerson } from './store'
import { readableMailboxes } from './service'

/**
 * Recipient autocomplete for the compose form (wish: "autocomplete for the
 * email addresses"): the people the caller knows whose name or address
 * contains what they typed — company members, the contacts the caller may see
 * (Contacts decides visibility; this only receives what it returned), and the
 * addresses mail in the caller's own mailboxes went to or came from. A plain
 * case-insensitive lookup, nothing semantic. While privacy mode is on
 * (phase-privacy-mode.md P3) no colleague is suggested: a member suggestion is
 * their address, and member addresses are not shown.
 */

export const RECIPIENT_SOURCES = ['member', 'contact', 'history'] as const
export type RecipientSource = (typeof RECIPIENT_SOURCES)[number]
export type RecipientSuggestion = { name: string | null; address: string; source: RecipientSource }

/** The caller's visible contacts with an email address (Contacts' own visibility rule already applied). */
export type VisibleContacts = () => Promise<{ name: string; address: string }[]>

export const RECIPIENT_LIMIT_MAX = 20
export const RECIPIENT_LIMIT_DEFAULT = 8
/** How many recent mails per mailbox and folder the history reads. */
const HISTORY_SCAN = 200
const MAX_QUERY_CHARS = 200

type Candidate = RecipientSuggestion & { order: number; mailed: number }

export async function suggestRecipients(
  deps: InboxDeps,
  userId: string,
  input: { query: string; limit?: number },
  contacts: VisibleContacts,
  privacy: PrivacyView,
): Promise<RecipientSuggestion[]> {
  const q = input.query.trim().toLowerCase().slice(0, MAX_QUERY_CHARS)
  if (q === '') return []
  const limit = Math.min(Math.max(1, input.limit ?? RECIPIENT_LIMIT_DEFAULT), RECIPIENT_LIMIT_MAX)

  const byAddress = new Map<string, Candidate>()
  let order = 0
  const add = (name: string | null, rawAddress: string, source: RecipientSource) => {
    const address = rawAddress.trim()
    if (!address.includes('@')) return
    const key = address.toLowerCase()
    const seen = byAddress.get(key)
    if (seen) {
      if (source === 'history') seen.mailed++
      if (!seen.name && name) seen.name = name
      return
    }
    byAddress.set(key, {
      name: name?.trim() || null,
      address,
      source,
      order: order++,
      mailed: source === 'history' ? 1 : 0,
    })
  }

  const isMember = (await deps.roleOf(userId)) !== null
  const [members, visible, history] = await Promise.all([
    isMember && !privacy.on ? deps.members() : Promise.resolve([]),
    contacts(),
    mailHistory(deps, userId),
  ])
  for (const mbr of members) add(mbr.name || null, mbr.email, 'member')
  for (const c of visible) add(c.name, c.address, 'contact')
  for (const p of history) add(p.name, p.address, 'history')

  const rank = (c: Candidate): number => {
    const address = c.address.toLowerCase()
    const name = (c.name ?? '').toLowerCase()
    if (address.startsWith(q) || name.startsWith(q)) return 0
    if (
      name.split(/\s+/).some((w) => w.startsWith(q)) ||
      address.split(/[@.]/).some((w) => w.startsWith(q))
    )
      return 1
    if (address.includes(q) || name.includes(q)) return 2
    return -1
  }
  return [...byAddress.values()]
    .map((c) => ({ c, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort(
      (a, b) =>
        a.r - b.r ||
        // Colleagues first among equally good matches.
        Number(b.c.source === 'member') - Number(a.c.source === 'member') ||
        b.c.mailed - a.c.mailed ||
        a.c.order - b.c.order,
    )
    .slice(0, limit)
    .map(({ c }) => ({ name: c.name, address: c.address, source: c.source }))
}

/**
 * "Send to the whole company": every person in the company (members, not AI
 * co-workers), each with name and address, for the compose form to expand into
 * one chip per person. Only a company member may list them. While privacy mode
 * is on the addresses are not shown, so this is refused (loud, never an empty list).
 */
export async function companyRecipients(
  deps: InboxDeps,
  userId: string,
  privacy: PrivacyView,
): Promise<{ name: string | null; address: string }[]> {
  if ((await deps.roleOf(userId)) === null) return []
  if (privacy.on) {
    throw new KernelError(
      'permission_denied',
      'Privacy mode is on: the company’s member addresses are not shown, so a mail cannot be addressed to the whole company from here.',
    )
  }
  const seen = new Set<string>()
  const out: { name: string | null; address: string }[] = []
  for (const mbr of await deps.members()) {
    if (mbr.kind === 'coworker') continue
    const address = mbr.email.trim()
    const key = address.toLowerCase()
    if (!address.includes('@') || seen.has(key)) continue
    seen.add(key)
    out.push({ name: mbr.name?.trim() || null, address })
  }
  return out
}

/** Who the caller's mailboxes wrote to (Sent) and heard from (Inbox), newest mail first. */
async function mailHistory(deps: InboxDeps, userId: string): Promise<MailPerson[]> {
  const boxes = await readableMailboxes(deps, userId)
  const own = new Set(boxes.flatMap((b) => [b.address, ...b.aliases].map((a) => a.toLowerCase())))
  const people: MailPerson[] = []
  for (const b of boxes) {
    const [sent, inbox] = await Promise.all([
      deps.store.listMessages(b.id, { folder: 'sent' }, HISTORY_SCAN),
      deps.store.listMessages(b.id, { folder: 'inbox' }, HISTORY_SCAN),
    ])
    for (const m of sent) people.push(...m.to, ...m.cc, ...m.bcc)
    for (const m of inbox) people.push(m.from)
  }
  return people.filter((p) => !own.has(p.address.toLowerCase()))
}
