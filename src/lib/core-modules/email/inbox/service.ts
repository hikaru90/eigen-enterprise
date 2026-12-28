import { aFormerMember } from '$lib/members/former-member'
import { m } from '$lib/paraglide/messages.js'
import type { DraftStore } from './draft-store'
import type { AddressRow, AttachmentRow, FolderCount, InboxStore, LabelRow, ListedMessage, ListQuery, MailboxRow, MessageRow, MessageSummary } from './store'
import type { TriageStore } from './triage-store'
import type { CoreEventType } from '$lib/kernel/event-catalog'
import type { MemberRole } from '$lib/server/auth/user-role'
import { InboxError } from './errors'
import {
  FOLDERS,
  LABEL_COLORS,
  LIST_FILTERS,
  LIST_SORTS,
  MAX_LABEL_CHARS,
  MOVE_TARGETS,
  normalizeLocalPart,
  suggestLocalPart,
  type Folder,
  type ListFilter,
  type ListSort,
  type MailboxKind,
  type MoveTarget,
} from './types'

/**
 * Mailboxes and who reads them (plan/email-inbox.md, owner decisions
 * 2026-11-12):
 * - the owner and admins assign addresses by hand and see counts and sizes —
 *   never subjects, senders or bodies;
 * - a personal mailbox is read only by its member (not the owner, not admins);
 * - a shared mailbox is read by its one owner (a member, wish 2026-12-04), or by
 *   the members of its group;
 * - someone no longer in the company reads nothing;
 * - no agent path: nothing here takes an agent principal.
 * Anything a person may not read answers `not_found`, as if it didn't exist.
 */

export type InboxMember = {
  id: string
  name: string
  email: string
  firstName: string | null
  lastName: string | null
  /** A person or an AI co-worker; absent counts as a person. */
  kind?: 'human' | 'coworker'
}
export type InboxGroup = { id: string; name: string; memberIds: string[] }
export type InboxDomain = { id: string; name: string }
export type InboxAudit = (event: { type: CoreEventType; principalId: string; payload: Record<string, unknown> }) => Promise<void>

export type InboxDeps = {
  store: InboxStore
  drafts: DraftStore
  triage: TriageStore
  roleOf: (userId: string) => Promise<MemberRole | null>
  members: () => Promise<InboxMember[]>
  groups: () => Promise<InboxGroup[]>
  /** Verified (sendable) company domains only. */
  domains: () => Promise<InboxDomain[]>
  audit: InboxAudit
  now?: () => Date
  newId?: () => string
}

export type MailboxView = {
  id: string
  address: string
  aliases: string[]
  kind: MailboxKind
  ownerUserId: string | null
  groupId: string | null
  displayName: string | null
  disabled: boolean
  aiTriage: boolean
  aiReplies: boolean
  aiSpam: boolean
}

export type AdminMailboxView = {
  id: string
  address: string
  aliases: string[]
  kind: MailboxKind
  /** The member's name (personal, or a shared one with an owner) or the group's name. */
  holder: string
  /** The accountable member of a shared mailbox with one owner; null otherwise. */
  ownerId: string | null
  groupId: string | null
  displayName: string | null
  disabled: boolean
  aiTriage: boolean
  aiReplies: boolean
  aiSpam: boolean
  messages: number
  unread: number
  sizeBytes: number
}

export type MailboxAdminView = {
  mailboxes: AdminMailboxView[]
  members: Array<{ id: string; name: string; suggested: string | null; mailbox: string | null }>
  groups: Array<{ id: string; name: string }>
  domains: InboxDomain[]
  /** Domains whose unknown addresses go to one mailbox; a domain absent here has it off. */
  catchAlls: Array<{ domainId: string; mailboxId: string }>
}

const now = (deps: InboxDeps) => deps.now?.() ?? new Date()
const newId = (deps: InboxDeps) => deps.newId?.() ?? crypto.randomUUID()
const byText = (a: string, b: string) => a.localeCompare(b)

async function assertAdmin(deps: InboxDeps, userId: string): Promise<void> {
  const role = await deps.roleOf(userId)
  if (role !== 'owner' && role !== 'admin') {
    throw new InboxError('forbidden', 'Only the owner or an admin can manage mailboxes.')
  }
}

function cleanDisplayName(input: string | null | undefined): string | null {
  const v = (input ?? '').trim()
  if (v.length > 120) throw new InboxError('invalid', 'Keep the name recipients see under 120 characters.')
  return v === '' ? null : v
}

/** A new address on a verified domain that nobody holds yet. */
async function freshAddress(deps: InboxDeps, localPart: string, domainId: string): Promise<{ address: string; domainId: string }> {
  const local = normalizeLocalPart(localPart)
  if (!local.ok) throw new InboxError('invalid', local.message)
  const domain = (await deps.domains()).find((d) => d.id === domainId)
  if (!domain) throw new InboxError('invalid', 'Pick a verified domain. Domains are added and verified under Setup › Account.')
  const address = `${local.value}@${domain.name.toLowerCase()}`
  if (await deps.store.getAddress(address)) throw new InboxError('taken', `${address} is already in use. Pick another address.`)
  return { address, domainId: domain.id }
}

function toView(m: MailboxRow, addresses: AddressRow[]): MailboxView {
  const mine = addresses.filter((a) => a.mailboxId === m.id)
  const primary = mine.find((a) => a.primary)
  if (!primary) throw new Error(`mailbox ${m.id} has no primary address`)
  return {
    id: m.id,
    address: primary.address,
    aliases: mine.filter((a) => !a.primary).map((a) => a.address).sort(byText),
    kind: m.kind,
    ownerUserId: m.ownerUserId,
    groupId: m.groupId,
    displayName: m.displayName,
    disabled: m.disabledAt !== null,
    aiTriage: m.aiTriage,
    aiReplies: m.aiReplies,
    aiSpam: m.aiSpam,
  }
}

async function viewOf(deps: InboxDeps, m: MailboxRow): Promise<MailboxView> {
  return toView(m, await deps.store.listAddresses())
}

async function create(
  deps: InboxDeps,
  actorId: string,
  owner: { kind: 'personal'; userId: string } | { kind: 'shared'; userId: string } | { kind: 'shared'; groupId: string },
  input: { localPart: string; domainId: string; displayName?: string | null },
): Promise<MailboxView> {
  const displayName = cleanDisplayName(input.displayName)
  const { address, domainId } = await freshAddress(deps, input.localPart, input.domainId)
  const at = now(deps)
  const mailbox: MailboxRow = {
    id: newId(deps),
    kind: owner.kind,
    ownerUserId: 'userId' in owner ? owner.userId : null,
    groupId: 'groupId' in owner ? owner.groupId : null,
    displayName,
    disabledAt: null,
    aiTriage: true,
    aiReplies: true,
    aiSpam: true,
    createdBy: actorId,
    createdAt: at,
    updatedAt: at,
  }
  await deps.store.insertMailbox(mailbox, { address, mailboxId: mailbox.id, domainId, primary: true, createdBy: actorId, createdAt: at })
  await deps.audit({
    type: 'email.mailbox_assigned',
    principalId: actorId,
    payload: {
      mailboxId: mailbox.id,
      address,
      kind: owner.kind,
      ...('userId' in owner ? { memberId: owner.userId } : { groupId: owner.groupId }),
    },
  })
  return viewOf(deps, mailbox)
}

/** The owner or an admin gives a member their personal mailbox (one per member). */
export async function assignPersonalMailbox(
  deps: InboxDeps,
  actorId: string,
  input: { memberId: string; localPart: string; domainId: string; displayName?: string | null },
): Promise<MailboxView> {
  await assertAdmin(deps, actorId)
  const member = (await deps.members()).find((m) => m.id === input.memberId)
  if (!member) throw new InboxError('not_found', 'No such member.')
  const existing = await deps.store.personalMailboxOf(member.id)
  if (existing) {
    const { address } = await viewOf(deps, existing)
    throw new InboxError('invalid', `${member.name || member.email} already has a mailbox (${address}). Add another address to it as an alias.`)
  }
  return create(deps, actorId, { kind: 'personal', userId: member.id }, input)
}

/**
 * The owner or an admin creates an address (hello@, info@, sales@) read by exactly one
 * member (`ownerId`, one accountable person) or by one group (`groupId`).
 */
export async function createSharedMailbox(
  deps: InboxDeps,
  actorId: string,
  input: { ownerId?: string; groupId?: string; localPart: string; domainId: string; displayName?: string | null },
): Promise<MailboxView> {
  await assertAdmin(deps, actorId)
  if (Boolean(input.ownerId) === Boolean(input.groupId)) {
    throw new InboxError('invalid', 'Pick one person or one group to read this address.')
  }
  if (input.ownerId) {
    const member = (await deps.members()).find((m) => m.id === input.ownerId)
    if (!member) throw new InboxError('not_found', 'No such member.')
    return create(deps, actorId, { kind: 'shared', userId: member.id }, input)
  }
  const group = (await deps.groups()).find((g) => g.id === input.groupId)
  if (!group) throw new InboxError('not_found', 'No such group.')
  return create(deps, actorId, { kind: 'shared', groupId: group.id }, input)
}

/**
 * A shared mailbox gets one accountable owner: another member, or a group mailbox
 * becomes one person's (the group no longer reads it). Personal mailboxes don't move.
 */
export async function setMailboxOwner(
  deps: InboxDeps,
  actorId: string,
  input: { mailboxId: string; memberId: string },
): Promise<MailboxView> {
  await assertAdmin(deps, actorId)
  const mailbox = await mailboxFor(deps, input.mailboxId)
  const members = await deps.members()
  if (mailbox.kind === 'personal') {
    const { address } = await viewOf(deps, mailbox)
    const holder = members.find((m) => m.id === mailbox.ownerUserId)
    throw new InboxError('invalid', `${address} is ${holder ? `${holder.name || holder.email}’s` : 'a member’s'} own mailbox. Only shared addresses change owner.`)
  }
  const member = members.find((m) => m.id === input.memberId)
  if (!member) throw new InboxError('not_found', 'No such member.')
  const at = now(deps)
  await deps.store.updateMailbox(mailbox.id, { ownerUserId: member.id, groupId: null, updatedAt: at })
  await deps.audit({
    type: 'email.mailbox_owner_changed',
    principalId: actorId,
    payload: {
      mailboxId: mailbox.id,
      from: mailbox.ownerUserId ? { memberId: mailbox.ownerUserId } : { groupId: mailbox.groupId },
      to: { memberId: member.id },
    },
  })
  return viewOf(deps, { ...mailbox, ownerUserId: member.id, groupId: null, updatedAt: at })
}

/**
 * A domain's catch-all: mail to an address on it that no mailbox holds goes to this
 * mailbox (`mailboxId` null turns it off — the default).
 */
export async function setCatchAll(
  deps: InboxDeps,
  actorId: string,
  input: { domainId: string; mailboxId: string | null },
): Promise<void> {
  await assertAdmin(deps, actorId)
  const domain = (await deps.domains()).find((d) => d.id === input.domainId)
  if (!domain) throw new InboxError('invalid', 'Pick a verified domain. Domains are added and verified under Setup › Account.')
  if (input.mailboxId === null) {
    await deps.store.clearCatchAll(domain.id)
  } else {
    const mailbox = await mailboxFor(deps, input.mailboxId)
    await deps.store.setCatchAll({ domainId: domain.id, domain: domain.name.toLowerCase(), mailboxId: mailbox.id, createdBy: actorId, createdAt: now(deps) })
  }
  await deps.audit({ type: 'email.catch_all_set', principalId: actorId, payload: { domainId: domain.id, mailboxId: input.mailboxId } })
}

async function mailboxFor(deps: InboxDeps, mailboxId: string): Promise<MailboxRow> {
  const m = await deps.store.getMailbox(mailboxId)
  if (!m) throw new InboxError('not_found', 'No such mailbox.')
  return m
}

/** Another address delivering into the same mailbox. */
export async function addAlias(
  deps: InboxDeps,
  actorId: string,
  input: { mailboxId: string; localPart: string; domainId: string },
): Promise<MailboxView> {
  await assertAdmin(deps, actorId)
  const mailbox = await mailboxFor(deps, input.mailboxId)
  const { address, domainId } = await freshAddress(deps, input.localPart, input.domainId)
  await deps.store.insertAddress({ address, mailboxId: mailbox.id, domainId, primary: false, createdBy: actorId, createdAt: now(deps) })
  await deps.audit({ type: 'email.mailbox_alias_added', principalId: actorId, payload: { mailboxId: mailbox.id, address } })
  return viewOf(deps, mailbox)
}

export async function removeAlias(deps: InboxDeps, actorId: string, input: { address: string }): Promise<void> {
  await assertAdmin(deps, actorId)
  const address = input.address.trim().toLowerCase()
  const row = await deps.store.getAddress(address)
  if (!row) throw new InboxError('not_found', `${address} isn’t an address of any mailbox.`)
  if (row.primary) throw new InboxError('invalid', `${address} is the mailbox’s main address, not an alias.`)
  await deps.store.deleteAlias(address)
  await deps.audit({ type: 'email.mailbox_alias_removed', principalId: actorId, payload: { mailboxId: row.mailboxId, address } })
}

/**
 * The mailbox's main address becomes another one (an alias of it may be promoted). The old main
 * address goes and stops receiving (decision 2026-11-26: fixing a typo must not keep the typo);
 * to keep receiving on it, add it back as an alias. The mail the mailbox holds stays.
 */
export async function changeMailboxAddress(
  deps: InboxDeps,
  actorId: string,
  input: { mailboxId: string; localPart: string; domainId: string },
): Promise<MailboxView> {
  await assertAdmin(deps, actorId)
  const mailbox = await mailboxFor(deps, input.mailboxId)
  const from = (await viewOf(deps, mailbox)).address
  const local = normalizeLocalPart(input.localPart)
  if (!local.ok) throw new InboxError('invalid', local.message)
  const domain = (await deps.domains()).find((d) => d.id === input.domainId)
  if (!domain) throw new InboxError('invalid', 'Pick a verified domain. Domains are added and verified under Setup › Account.')
  const to = `${local.value}@${domain.name.toLowerCase()}`
  if (to === from) throw new InboxError('invalid', `${to} is already this mailbox’s address.`)
  const held = await deps.store.getAddress(to)
  if (held && held.mailboxId !== mailbox.id) throw new InboxError('taken', `${to} is already in use. Pick another address.`)
  await deps.store.replacePrimary(mailbox.id, { address: to, mailboxId: mailbox.id, domainId: domain.id, primary: true, createdBy: actorId, createdAt: now(deps) })
  await deps.audit({ type: 'email.mailbox_address_changed', principalId: actorId, payload: { mailboxId: mailbox.id, from, to } })
  return viewOf(deps, mailbox)
}

/**
 * The mailbox goes for good: its addresses stop receiving, and the mail it holds, its attachments'
 * records and its labels are deleted. A member whose personal mailbox is deleted can be given a new one.
 */
export async function deleteMailbox(deps: InboxDeps, actorId: string, input: { mailboxId: string }): Promise<{ address: string; messages: number }> {
  await assertAdmin(deps, actorId)
  const mailbox = await mailboxFor(deps, input.mailboxId)
  const { address } = await viewOf(deps, mailbox)
  const messages = (await deps.store.stats()).get(mailbox.id)?.messages ?? 0
  await deps.store.deleteMailbox(mailbox.id)
  await deps.audit({ type: 'email.mailbox_deleted', principalId: actorId, payload: { mailboxId: mailbox.id, address, kind: mailbox.kind, messages } })
  return { address, messages }
}

/** A disabled mailbox receives no new mail; what it holds stays readable. */
export async function setMailboxDisabled(
  deps: InboxDeps,
  actorId: string,
  input: { mailboxId: string; disabled: boolean },
): Promise<MailboxView> {
  await assertAdmin(deps, actorId)
  const mailbox = await mailboxFor(deps, input.mailboxId)
  const at = now(deps)
  const disabledAt = input.disabled ? (mailbox.disabledAt ?? at) : null
  await deps.store.updateMailbox(mailbox.id, { disabledAt, updatedAt: at })
  await deps.audit({
    type: input.disabled ? 'email.mailbox_disabled' : 'email.mailbox_enabled',
    principalId: actorId,
    payload: { mailboxId: mailbox.id },
  })
  return viewOf(deps, { ...mailbox, disabledAt })
}

/**
 * A mailbox's three AI switches: to-dos or a summary above arrived mail, replies prepared as drafts,
 * and spam sorted into Spam by the decision model.
 * Its readers decide for their own mailbox; the owner and admins for any.
 */
export async function setMailboxAi(
  deps: InboxDeps,
  actorId: string,
  input: { mailboxId: string; triage?: boolean; replies?: boolean; spam?: boolean },
): Promise<MailboxView> {
  const role = await deps.roleOf(actorId)
  const mailbox =
    role === 'owner' || role === 'admin'
      ? await mailboxFor(deps, input.mailboxId)
      : await readable(deps, actorId, input.mailboxId)
  const aiTriage = input.triage ?? mailbox.aiTriage
  const aiReplies = input.replies ?? mailbox.aiReplies
  const aiSpam = input.spam ?? mailbox.aiSpam
  await deps.store.updateMailbox(mailbox.id, { aiTriage, aiReplies, aiSpam, updatedAt: now(deps) })
  await deps.audit({
    type: 'email.mailbox_ai_set',
    principalId: actorId,
    payload: { mailboxId: mailbox.id, triage: aiTriage, replies: aiReplies, spam: aiSpam },
  })
  return viewOf(deps, { ...mailbox, aiTriage, aiReplies, aiSpam })
}

/** Email settings › Mailboxes: addresses, holders and counts — no mail content. */
export async function mailboxAdmin(deps: InboxDeps, actorId: string): Promise<MailboxAdminView> {
  await assertAdmin(deps, actorId)
  const [mailboxes, addresses, stats, members, groups, domains, catchAlls] = await Promise.all([
    deps.store.listMailboxes(),
    deps.store.listAddresses(),
    deps.store.stats(),
    deps.members(),
    deps.groups(),
    deps.domains(),
    deps.store.listCatchAlls(),
  ])
  const memberName = new Map(members.map((m) => [m.id, m.name || m.email]))
  const groupName = new Map(groups.map((g) => [g.id, g.name]))
  const views = mailboxes.map((m) => toView(m, addresses))
  const personalOf = new Map(views.filter((v) => v.kind === 'personal' && v.ownerUserId).map((v) => [v.ownerUserId!, v.address]))
  return {
    mailboxes: views
      .map((v): AdminMailboxView => {
        const s = stats.get(v.id) ?? { messages: 0, unread: 0, sizeBytes: 0 }
        const byMember = v.kind === 'personal' || v.groupId === null
        const holder = byMember ? memberName.get(v.ownerUserId!) : groupName.get(v.groupId!)
        return {
          id: v.id,
          address: v.address,
          aliases: v.aliases,
          kind: v.kind,
          holder: holder ?? (byMember ? aFormerMember() : m.email_mailboxes_holder_deleted_group()),
          ownerId: v.kind === 'shared' ? v.ownerUserId : null,
          groupId: v.groupId,
          displayName: v.displayName,
          disabled: v.disabled,
          aiTriage: v.aiTriage,
          aiReplies: v.aiReplies,
          aiSpam: v.aiSpam,
          ...s,
        }
      })
      .sort((a, b) => byText(a.address, b.address)),
    members: members
      .map((m) => ({ id: m.id, name: m.name || m.email, suggested: suggestLocalPart(m), mailbox: personalOf.get(m.id) ?? null }))
      .sort((a, b) => byText(a.name, b.name)),
    groups: groups.map((g) => ({ id: g.id, name: g.name })).sort((a, b) => byText(a.name, b.name)),
    domains: [...domains].sort((a, b) => byText(a.name, b.name)),
    catchAlls: catchAlls.map((c) => ({ domainId: c.domainId, mailboxId: c.mailboxId })),
  }
}

async function canRead(deps: InboxDeps, userId: string, m: MailboxRow, groups?: InboxGroup[]): Promise<boolean> {
  if (m.kind === 'personal' || m.ownerUserId !== null) return m.ownerUserId === userId
  const all = groups ?? (await deps.groups())
  return all.some((g) => g.id === m.groupId && g.memberIds.includes(userId))
}

/** The members who read a mailbox now: its holder, or its group's people. */
export async function mailboxReaders(deps: InboxDeps, mailboxId: string): Promise<string[]> {
  const box = await deps.store.getMailbox(mailboxId)
  if (!box) return []
  const groups = await deps.groups()
  const out: string[] = []
  for (const member of await deps.members()) if ((await deps.roleOf(member.id)) && (await canRead(deps, member.id, box, groups))) out.push(member.id)
  return out
}

/** The mailboxes this person reads: their own first, then shared ones by address. */
export async function readableMailboxes(deps: InboxDeps, userId: string): Promise<MailboxView[]> {
  if (!(await deps.roleOf(userId))) return []
  const [mailboxes, addresses, groups] = await Promise.all([deps.store.listMailboxes(), deps.store.listAddresses(), deps.groups()])
  const mine: MailboxRow[] = []
  for (const m of mailboxes) if (await canRead(deps, userId, m, groups)) mine.push(m)
  return mine
    .map((m) => toView(m, addresses))
    .sort((a, b) => Number(b.kind === 'personal') - Number(a.kind === 'personal') || byText(a.address, b.address))
}

/** The mailbox, if this person may read it; otherwise "not found". */
async function readable(deps: InboxDeps, userId: string, mailboxId: string): Promise<MailboxRow> {
  const notFound = new InboxError('not_found', 'No such mailbox.')
  if (!(await deps.roleOf(userId))) throw notFound
  const m = await deps.store.getMailbox(mailboxId)
  if (!m || !(await canRead(deps, userId, m))) throw notFound
  return m
}

/** The mailbox with its addresses, if this person may read it; otherwise "not found". */
export async function readableMailbox(deps: InboxDeps, userId: string, mailboxId: string): Promise<MailboxView> {
  return viewOf(deps, await readable(deps, userId, mailboxId))
}

export const MESSAGE_PAGE = 100

export async function listMessages(
  deps: InboxDeps,
  userId: string,
  input: { mailboxId: string; folder: Folder },
): Promise<MessageSummary[]> {
  const m = await readable(deps, userId, input.mailboxId)
  return deps.store.listMessages(m.id, { folder: input.folder }, MESSAGE_PAGE)
}

export async function getMessage(deps: InboxDeps, userId: string, messageId: string): Promise<MessageRow> {
  const msg = await deps.store.getMessage(messageId)
  if (!msg) throw new InboxError('not_found', 'No such mail.')
  try {
    await readable(deps, userId, msg.mailboxId)
  } catch {
    throw new InboxError('not_found', 'No such mail.')
  }
  return msg
}

// ─── reading (S4) ─────────────────────────────────────────────────────────────

/** Whether this person reads the mailbox now — the live stream asks this for every event. */
export async function canReadMailbox(deps: InboxDeps, userId: string, mailboxId: string): Promise<boolean> {
  try {
    await readable(deps, userId, mailboxId)
    return true
  } catch (err) {
    if (err instanceof InboxError && err.code === 'not_found') return false
    throw err
  }
}

/** Total and unread for every folder of a mailbox (zero when empty). */
export async function folderCounts(deps: InboxDeps, userId: string, mailboxId: string): Promise<Record<Folder, FolderCount>> {
  const m = await readable(deps, userId, mailboxId)
  const counts = await deps.store.folderCounts(m.id)
  return Object.fromEntries(FOLDERS.map((f) => [f, counts.get(f) ?? { total: 0, unread: 0 }])) as Record<Folder, FolderCount>
}

export const MAX_SEARCH_CHARS = 200

/**
 * One view of a mailbox: a folder, Starred (`view: 'starred'`) or a label (`labelId`) — the last two span
 * every folder but Spam and Trash. `search` is the reader's search box (a literal substring, never a
 * classifier); `filter` narrows to unread mail or mail with attachments; `sort` is by received time.
 */
export async function listFolder(
  deps: InboxDeps,
  userId: string,
  input: {
    mailboxId: string
    folder?: Folder
    view?: 'starred'
    labelId?: string
    search?: string | null
    filter?: ListFilter | null
    sort?: ListSort | null
  },
): Promise<ListedMessage[]> {
  const search = (input.search ?? '').trim()
  if (search.length > MAX_SEARCH_CHARS) throw new InboxError('invalid', `Keep the search under ${MAX_SEARCH_CHARS} characters.`)
  if (input.filter && !(LIST_FILTERS as readonly string[]).includes(input.filter)) throw new InboxError('invalid', 'Unknown filter.')
  if (input.sort && !(LIST_SORTS as readonly string[]).includes(input.sort)) throw new InboxError('invalid', 'Unknown sort order.')
  const m = await readable(deps, userId, input.mailboxId)
  const query: ListQuery = { folder: input.folder ?? null }
  if (input.view === 'starred') query.starred = true
  if (input.labelId !== undefined) {
    const label = await deps.store.getLabel(input.labelId)
    if (!label || label.mailboxId !== m.id) throw new InboxError('not_found', 'No such label.')
    query.labelId = label.id
  }
  if (query.folder === null && !query.starred && query.labelId === undefined) {
    throw new InboxError('invalid', 'Pick a folder, Starred or a label.')
  }
  if (search !== '') query.search = search
  if (input.filter) query.filter = input.filter
  if (input.sort) query.sort = input.sort
  return deps.store.listMessages(m.id, query, MESSAGE_PAGE)
}

// ─── labels ───────────────────────────────────────────────────────────────────

/** A mailbox's labels, by name; whoever reads the mailbox sees and uses them. */
export async function listLabels(deps: InboxDeps, userId: string, mailboxId: string): Promise<LabelRow[]> {
  const m = await readable(deps, userId, mailboxId)
  return deps.store.listLabels(m.id)
}

export async function createLabel(
  deps: InboxDeps,
  userId: string,
  input: { mailboxId: string; name: string; color: string },
): Promise<LabelRow> {
  const m = await readable(deps, userId, input.mailboxId)
  const name = input.name.trim().replace(/\s+/g, ' ')
  if (name === '') throw new InboxError('invalid', 'Give the label a name.')
  if (name.length > MAX_LABEL_CHARS) throw new InboxError('invalid', `Keep a label name to ${MAX_LABEL_CHARS} characters.`)
  if (!(LABEL_COLORS as readonly string[]).includes(input.color)) throw new InboxError('invalid', 'Pick one of the label colours.')
  const clash = (await deps.store.listLabels(m.id)).find((l) => l.name.toLowerCase() === name.toLowerCase())
  if (clash) throw new InboxError('invalid', `There is already a label called “${clash.name}”.`)
  const row: LabelRow = {
    id: newId(deps),
    mailboxId: m.id,
    name,
    color: input.color as LabelRow['color'],
    createdBy: userId,
    createdAt: now(deps),
  }
  await deps.store.insertLabel(row)
  return row
}

/** The label is gone from the mailbox and from every mail; the mail itself stays where it is. */
export async function deleteLabel(deps: InboxDeps, userId: string, input: { labelId: string }): Promise<void> {
  const label = await deps.store.getLabel(input.labelId)
  if (!label) throw new InboxError('not_found', 'No such label.')
  try {
    await readable(deps, userId, label.mailboxId)
  } catch {
    throw new InboxError('not_found', 'No such label.')
  }
  await deps.store.deleteLabel(label.id)
}

/** The labels on one mail this person reads. */
export async function messageLabelIds(deps: InboxDeps, userId: string, messageId: string): Promise<string[]> {
  const msg = await getMessage(deps, userId, messageId)
  return deps.store.messageLabelIds(msg.id)
}

/** Puts a label on a mail or takes it off — only a label of the mail's own mailbox. */
export async function setMessageLabel(
  deps: InboxDeps,
  userId: string,
  input: { messageId: string; labelId: string; on: boolean },
): Promise<void> {
  const msg = await getMessage(deps, userId, input.messageId)
  const label = await deps.store.getLabel(input.labelId)
  if (!label || label.mailboxId !== msg.mailboxId) throw new InboxError('not_found', 'No such label.')
  await deps.store.setMessageLabel(msg.id, label.id, input.on)
}

export type ThreadView = {
  /** The mail that was opened. */
  message: MessageRow
  /** Every mail of its thread in the same mailbox (the opened one included), oldest first. */
  messages: MessageRow[]
  /** Attachments per message id (an entry for every message). */
  attachments: Map<string, AttachmentRow[]>
}

export async function getThread(deps: InboxDeps, userId: string, messageId: string): Promise<ThreadView> {
  const message = await getMessage(deps, userId, messageId)
  const messages = await deps.store.threadMessages(message.mailboxId, message.threadId)
  const attachments = new Map<string, AttachmentRow[]>()
  for (const m of messages) attachments.set(m.id, await deps.store.listAttachments(m.id))
  return { message, messages, attachments }
}

export async function setRead(deps: InboxDeps, userId: string, input: { messageId: string; read: boolean }): Promise<void> {
  const m = await getMessage(deps, userId, input.messageId)
  // Reading again keeps the first time it was read.
  const readAt = input.read ? (m.readAt ?? now(deps)) : null
  await deps.store.updateMessage(m.id, { readAt })
}

export async function setStarred(deps: InboxDeps, userId: string, input: { messageId: string; starred: boolean }): Promise<void> {
  const m = await getMessage(deps, userId, input.messageId)
  await deps.store.updateMessage(m.id, { starred: input.starred })
}

/**
 * Archive, Trash, Spam, and back to the Inbox ("Not spam"). No mail is deleted for good here; an AI
 * reply suggestion nobody took up goes with a mail that leaves the inbox (a taken-up draft stays).
 *
 * "Not spam" (Spam → Inbox) is remembered for the mailbox: later mail from that address goes to the
 * Inbox when the receiving checks prove it is theirs (./ingest.ts). Moving a mail to Spam forgets it.
 */
export async function moveMessage(deps: InboxDeps, userId: string, input: { messageId: string; folder: MoveTarget }): Promise<void> {
  if (!(MOVE_TARGETS as readonly string[]).includes(input.folder)) {
    throw new InboxError('invalid', 'Mail can be moved to the Inbox, Archive, Trash or Spam.')
  }
  const m = await getMessage(deps, userId, input.messageId)
  // Remembered before the move: if either write fails, the mail is still where it was and the move can be repeated.
  const sender = m.from.address.trim().toLowerCase()
  if (input.folder === 'spam') await deps.store.distrustSender(m.mailboxId, sender)
  else if (input.folder === 'inbox' && m.folder === 'spam') {
    await deps.store.trustSender({ mailboxId: m.mailboxId, address: sender, createdBy: userId, createdAt: now(deps) })
  }
  await deps.store.updateMessage(m.id, { folder: input.folder })
  // A mail put away takes its untouched AI reply suggestion with it: nobody cleans up Drafts.
  if (input.folder !== 'inbox') await deps.drafts.dropSuggestions([m.id])
}

/** At most this many mails per bulk change (one list page is MESSAGE_PAGE). */
export const BULK_MAIL_MAX = 100

/** What a bulk change does to every selected mail; at least one part. */
export type MailChange = {
  folder?: MoveTarget
  read?: boolean
  starred?: boolean
  label?: { labelId: string; on: boolean }
}

export type BulkMailResult = {
  updated: string[]
  /** The mails that could not be changed and why (e.g. not yours to read: "No such mail."). */
  errors: { messageId: string; error: string }[]
}

/**
 * The list's selection: one change on several mails. Each mail is checked like
 * the single-mail call (setRead, setStarred, setMessageLabel, moveMessage); a
 * refused mail lands in `errors`, the others still change. The move goes last,
 * so a label or star lands before the mail leaves the folder.
 */
export async function updateMany(
  deps: InboxDeps,
  userId: string,
  input: { messageIds: string[]; change: MailChange },
): Promise<BulkMailResult> {
  const ids = [...new Set(input.messageIds)]
  if (ids.length === 0) throw new InboxError('invalid', 'Pick at least one mail.')
  if (ids.length > BULK_MAIL_MAX) throw new InboxError('invalid', `At most ${BULK_MAIL_MAX} mails at once.`)
  const { folder, read, starred, label } = input.change
  if (folder === undefined && read === undefined && starred === undefined && label === undefined) {
    throw new InboxError('invalid', 'Say what to change: folder, read, starred or label.')
  }
  const out: BulkMailResult = { updated: [], errors: [] }
  for (const messageId of ids) {
    try {
      if (read !== undefined) await setRead(deps, userId, { messageId, read })
      if (starred !== undefined) await setStarred(deps, userId, { messageId, starred })
      if (label) await setMessageLabel(deps, userId, { messageId, ...label })
      if (folder !== undefined) await moveMessage(deps, userId, { messageId, folder })
      out.updated.push(messageId)
    } catch (err) {
      if (!(err instanceof InboxError)) throw err
      out.errors.push({ messageId, error: err.message })
    }
  }
  return out
}

/**
 * Deletes mails for good — only from Trash (anything else is moved there first,
 * so nothing vanishes in one step). Each mail is checked like the single-mail
 * calls; a refused one lands in `errors`, the others are still deleted.
 */
export async function deleteForever(deps: InboxDeps, userId: string, input: { messageIds: string[] }): Promise<{ deleted: string[]; errors: { messageId: string; error: string }[] }> {
  const ids = [...new Set(input.messageIds)]
  if (ids.length === 0) throw new InboxError('invalid', 'Pick at least one mail.')
  if (ids.length > BULK_MAIL_MAX) throw new InboxError('invalid', `At most ${BULK_MAIL_MAX} mails at once.`)
  const out = { deleted: [] as string[], errors: [] as { messageId: string; error: string }[] }
  for (const messageId of ids) {
    try {
      const m = await getMessage(deps, userId, messageId)
      if (m.folder !== 'trash') throw new InboxError('invalid', 'Only mail in Trash can be deleted for good. Move it to Trash first.')
      await deps.store.deleteMessage(m.id)
      out.deleted.push(messageId)
    } catch (err) {
      if (!(err instanceof InboxError)) throw err
      out.errors.push({ messageId, error: err.message })
    }
  }
  return out
}

/** An attachment with its mail, if this person reads the mail's mailbox; otherwise "not found". */
export async function attachmentFor(
  deps: InboxDeps,
  userId: string,
  attachmentId: string,
): Promise<{ attachment: AttachmentRow; message: MessageRow }> {
  const attachment = await deps.store.getAttachment(attachmentId)
  if (!attachment) throw new InboxError('not_found', 'No such attachment.')
  try {
    return { attachment, message: await getMessage(deps, userId, attachment.messageId) }
  } catch (err) {
    if (err instanceof InboxError && err.code === 'not_found') throw new InboxError('not_found', 'No such attachment.')
    throw err
  }
}

/** Every address that should receive mail now (enabled mailboxes, aliases included) — the SES rule recipients (S2). */
export async function receivingAddresses(deps: InboxDeps): Promise<string[]> {
  const [mailboxes, addresses] = await Promise.all([deps.store.listMailboxes(), deps.store.listAddresses()])
  const enabled = new Set(mailboxes.filter((m) => m.disabledAt === null).map((m) => m.id))
  return addresses
    .filter((a) => enabled.has(a.mailboxId))
    .map((a) => a.address)
    .sort(byText)
}
