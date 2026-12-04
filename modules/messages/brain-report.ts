import type { BrainAudience, BrainItem } from '$lib/server/brain/intake/types'
import type { DesiredSource, ReconcileDeps, ReconcileResult } from '$lib/server/brain/intake/reconcile'
import type { Grant } from './access-port'
import type { Conversation, Directory, Message, MessagesStore } from './store'

/**
 * Messages' reports to the company brain (plan/phase-brain-wiki.md W1): one item per message with
 * a body (sourceKind `message`; call lines and empty voice/attachment posts carry no text), text =
 * the author's name and the body, ref = the message in its conversation. Audience = who may read
 * the conversation, from structured state:
 * - a channel with a whole-company grant (a public channel every member can join) → `company`;
 * - a private channel → `members`: the people and group members its grants name (its creator when
 *   none are left);
 * - a DM or group DM → `members`: its member rows.
 *
 * Who may read a channel changes outside Messages (the access contract's grants, group membership),
 * and posts, edits and deletes have several write sites, so Messages is reconciled like Drive
 * (src/lib/server/brain/intake/reconcile.ts): on its module tick, at most once a minute, every live
 * message is diffed against the intake — new → upsert, edited (edited_at, the version, moved on) →
 * upsert, the conversation's audience changed (made private, a member added) → upsert at the next
 * version, deleted → delete. `brain.intake_backfill` runs the same reconcile.
 */

export const MESSAGES_BRAIN_KINDS = ['message'] as const
const MODULE = 'messages'
const KIND = 'message'
export const MESSAGES_BRAIN_RECONCILE_EVERY_MS = 60_000

/** A conversation's audience: see the module comment. */
export function conversationAudience(
  c: Pick<Conversation, 'kind' | 'createdBy'>,
  memberIds: readonly string[],
  channelGrants: readonly Grant[],
  groupMembers: (groupId: string) => readonly string[],
): BrainAudience {
  if (c.kind === 'dm') return { kind: 'members', userIds: [...new Set(memberIds)].sort() }
  if (channelGrants.some((g) => g.subject.kind === 'company')) return { kind: 'company' }
  const people = new Set<string>()
  for (const g of channelGrants) {
    if (g.subject.kind === 'user') people.add(g.subject.userId)
    else if (g.subject.kind === 'group') for (const u of groupMembers(g.subject.groupId)) people.add(u)
  }
  if (people.size === 0) people.add(c.createdBy)
  return { kind: 'members', userIds: [...people].sort() }
}

/** Where a message is cited: its conversation, its thread when it is a reply, and the message. */
export function messageRef(m: Pick<Message, 'id' | 'conversationId' | 'parentId'>): string {
  const q = new URLSearchParams({ c: m.conversationId })
  if (m.parentId) q.set('t', m.parentId)
  q.set('m', m.id)
  return `/messages?${q.toString()}`
}

export type MessagesBrainDeps = {
  store: Pick<MessagesStore, 'listConversations' | 'memberIds' | 'brainSources' | 'getMessages'>
  directory: Pick<Directory, 'listPeople' | 'formerNames'>
  /** Direct grants on these channels. */
  channelGrants: (channelIds: string[]) => Promise<Grant[]>
  groups: () => Promise<Array<{ id: string; memberIds: string[] }>>
  reconcile: (args: ReconcileDeps) => Promise<ReconcileResult>
}

const LOAD_CHUNK = 500

/** Reconciles every message into the intake (see the module comment). */
export async function reconcileMessagesBrain(deps: MessagesBrainDeps): Promise<ReconcileResult> {
  const conversations = await deps.store.listConversations()
  const channels = conversations.filter((c) => c.kind === 'channel').map((c) => c.id)
  const grants: Grant[] = []
  for (let i = 0; i < channels.length; i += LOAD_CHUNK) grants.push(...(await deps.channelGrants(channels.slice(i, i + LOAD_CHUNK))))
  const grantsBy = new Map<string, Grant[]>()
  for (const g of grants) grantsBy.set(g.resourceId, [...(grantsBy.get(g.resourceId) ?? []), g])
  const members = new Map((await deps.groups()).map((g) => [g.id, g.memberIds]))

  const byId = new Map<string, { c: Conversation; audience: BrainAudience }>()
  for (const c of conversations) {
    const memberIds = c.kind === 'dm' ? await deps.store.memberIds(c.id) : []
    if (c.kind === 'dm' && memberIds.length === 0) continue
    byId.set(c.id, { c, audience: conversationAudience(c, memberIds, grantsBy.get(c.id) ?? [], (g) => members.get(g) ?? []) })
  }

  const desired: DesiredSource[] = []
  const conversationOf = new Map<string, string>()
  for (const s of await deps.store.brainSources()) {
    const conv = byId.get(s.conversationId)
    if (!conv) continue
    conversationOf.set(s.id, s.conversationId)
    desired.push({ sourceId: s.id, contentVersion: s.version, audience: conv.audience, ownerUserId: s.authorId })
  }
  // Bodies are loaded only for the messages the reconcile is about to report.
  const loaded = new Map<string, Message>()
  const prepare = async (planned: DesiredSource[]) => {
    const ids = planned.map((d) => d.sourceId)
    for (let i = 0; i < ids.length; i += LOAD_CHUNK)
      for (const m of await deps.store.getMessages(ids.slice(i, i + LOAD_CHUNK))) loaded.set(m.id, m)
  }

  const [people, former] = await Promise.all([deps.directory.listPeople(), deps.directory.formerNames()])
  const names = new Map(people.map((p) => [p.id, p.name]))
  // The graph links only human members to people entities; an AI co-worker or a removed member as
  // author gets no hint (its name still stands in the text).
  const humans = new Set(people.filter((p) => p.kind === 'human').map((p) => p.id))
  const nameOf = (userId: string) => names.get(userId) ?? former.get(userId) ?? 'Someone'

  return deps.reconcile({
    sourceModule: MODULE,
    sourceKind: KIND,
    desired,
    prepare,
    build: async (source, version): Promise<BrainItem | null> => {
      const m = loaded.get(source.sourceId)
      const conv = byId.get(conversationOf.get(source.sourceId) ?? '')
      if (!m || !conv || m.deletedAt || m.body === '') return null
      return {
        sourceModule: MODULE,
        sourceKind: KIND,
        sourceId: m.id,
        version,
        ownerUserId: m.authorId,
        audience: source.audience,
        title: conv.c.kind === 'channel' ? `#${conv.c.name ?? 'channel'}` : 'Direct message',
        text: `${nameOf(m.authorId)}: ${m.body}`,
        occurredAt: m.createdAt,
        ref: messageRef(m),
        ...(humans.has(m.authorId) ? { entityHints: { userIds: [m.authorId] } } : {}),
      }
    },
  })
}

/** The live deps: the live store and directory, the access contract's channel grants, the groups. */
export async function liveMessagesBrainDeps(): Promise<MessagesBrainDeps> {
  const [{ messagesDeps }, { dbAccessStore }, { dbGroupStore }, { reconcileSources }] = await Promise.all([
    import('./live'),
    import('$lib/server/access/db-store'),
    import('$lib/server/members/groups-db-store'),
    import('$lib/server/brain/intake/reconcile'),
  ])
  const deps = await messagesDeps()
  return {
    store: deps.store,
    directory: deps.directory,
    channelGrants: async (ids) => (await dbAccessStore.grantsOn(ids.map((resourceId) => ({ resourceType: 'channel' as const, resourceId })))) as Grant[],
    groups: () => dbGroupStore.listGroups(),
    reconcile: reconcileSources,
  }
}

/** Messages' brain reconcile on its module tick: at most once a minute; a failure is logged, never thrown into the tick. */
export function createMessagesBrainTick(deps: { run: () => Promise<ReconcileResult>; now: () => Date; log: (m: string, f: Record<string, unknown>) => void }) {
  let lastRun: number | null = null
  return async () => {
    const at = deps.now().getTime()
    if (lastRun !== null && at - lastRun < MESSAGES_BRAIN_RECONCILE_EVERY_MS) return
    lastRun = at
    try {
      await deps.run()
    } catch (err) {
      deps.log('[messages] brain reconcile failed', { message: err instanceof Error ? err.message : String(err) })
    }
  }
}

export const tickMessagesBrain = createMessagesBrainTick({
  run: async () => reconcileMessagesBrain(await liveMessagesBrainDeps()),
  now: () => new Date(),
  log: (message, fields) => console.error(message, fields),
})
