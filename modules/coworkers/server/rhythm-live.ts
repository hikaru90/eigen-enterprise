import type { NoticeDeps } from './notices'
import type { RhythmDeps, RhythmTarget, TargetAccess } from './rhythms'
import { messagesChatNow } from './messages-port'

/**
 * Live wiring of the rhythms and the "Needs you" notices (C6): the Postgres
 * stores, the co-workers service, Messages for who may post and see where, and
 * this process's co-worker turns to start a queued run.
 */

/** Messages decides: a co-worker posts where it may post (canUse 'edit'); a member sees what they may view, anyone else public channels. */
export const liveRhythmTargets: TargetAccess = {
  async coworkerMayPost(coworkerUserId, conversationId) {
    const d = await messagesChatNow()
    if (!d.isId(conversationId)) return false
    const c = await d.getConversation(conversationId)
    return c !== null && (await d.canUse(coworkerUserId, c, 'edit'))
  },
  async titleFor(readerId, conversationId, coworkerUserId) {
    const d = await messagesChatNow()
    if (!d.isId(conversationId)) return null
    const c = await d.getConversation(conversationId)
    if (!c) return null
    const member = (await d.role(readerId)) !== null
    const may = member ? await d.canUse(readerId, c, 'view') : c.kind === 'channel' && !c.private && !c.archived
    if (!may) return null
    if (c.kind === 'channel') return `#${c.name}`
    const people = new Map((await d.listPeople()).map((p) => [p.id, p.name]))
    const others = (await d.memberIds(c.id)).filter((id) => id !== coworkerUserId)
    return others.map((id) => people.get(id) ?? 'Former member').join(', ')
  },
  // Only what a target needs: may the co-worker post, may the reader see it, its title. Not
  // Messages' listConversations — that summarizes every conversation (unread counts …) one by
  // one, and with a few hundred channels Settings → Co-workers took 20 s per co-worker.
  async listFor(coworkerUserId, readerId) {
    const d = await messagesChatNow()
    const [role, channels, dms, people] = await Promise.all([
      d.role(readerId),
      d.listChannels(),
      d.listDmsFor(coworkerUserId),
      d.listPeople(),
    ])
    const member = role !== null
    const names = new Map(people.map((p) => [p.id, p.name.trim() || p.email]))
    const open = channels.filter((c) => !c.archived).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
    const dmsNewestFirst = [...dms].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    // Each check over all of them at once (usableAmong): per channel one by one, a few hundred
    // channels took a few hundred access reads per co-worker, and the page lists every co-worker.
    const postable = await d.usableAmong(coworkerUserId, [...open, ...dmsNewestFirst], 'edit')
    const candidates = [...open, ...dmsNewestFirst].filter((c) => postable.has(c.id))
    const readable = member
      ? await d.usableAmong(readerId, candidates, 'view')
      : new Set(candidates.filter((c) => c.kind === 'channel' && !c.private).map((c) => c.id))
    return Promise.all(
      candidates
        .filter((c) => readable.has(c.id))
        .map(async (c): Promise<RhythmTarget> => {
          if (c.kind === 'channel') return { id: c.id, kind: c.kind, title: `#${c.name ?? ''}` }
          const others = (await d.memberIds(c.id)).filter((id) => id !== coworkerUserId)
          const title = others.length === 0 ? 'Just you' : others.map((id) => names.get(id) ?? 'Former member').join(', ')
          return { id: c.id, kind: c.kind, title }
        }),
    )
  },
}

export async function liveRhythmDeps(): Promise<RhythmDeps> {
  const [{ liveRhythmStore }, { liveCoworkerRunStore }, coworkers, { startCoworkerWork, runningCoworkerTurns }] = await Promise.all([
    import('./db-rhythm-store'),
    import('./db-run-store'),
    import('./index'),
    import('./task-work'),
  ])
  return {
    store: liveRhythmStore,
    runs: liveCoworkerRunStore,
    coworkers: { get: coworkers.getCoworker },
    targets: liveRhythmTargets,
    start: startCoworkerWork,
    ready: () => {
      runningCoworkerTurns()
    },
  }
}

export async function liveNoticeDeps(): Promise<NoticeDeps> {
  const [{ liveCoworkerRunStore }, coworkers] = await Promise.all([import('./db-run-store'), import('./index')])
  return {
    runs: liveCoworkerRunStore,
    nameOf: async (id) => (await coworkers.getCoworker(id)).name,
    visible: async (readerId, ids) => {
      const d = await messagesChatNow()
      const out = new Set<string>()
      for (const id of new Set(ids)) {
        const c = await d.getConversation(id)
        if (c && (await d.canUse(readerId, c))) out.add(id)
      }
      return out
    },
  }
}
