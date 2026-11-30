import type { ShareWhereStore } from './share-where'
import type { PresenceTracker } from './tracker'
import type { CallsInCall, CallsInCallWatcher } from '$lib/ports/calls'
import { startPresence } from './start'

export { PresenceTracker, type Presence, type PresenceStatus, type HeartbeatState } from './tracker'
export type { ShareWhereStore } from './share-where'

/**
 * This os process's presence (plan/contribute-round-3.md decision 4): in
 * memory, fed by heartbeats (POST /api/messages/presence) and by the Calls
 * module's live state (its port `calls.in-call`); delivered on the Messages live feed. Nothing is
 * stored, so a restart resets everyone to offline until their next heartbeat
 * (≤ 25 s later).
 *
 * Blue-green deploys run two processes for a moment, each with its own
 * presence: a heartbeat lands on one of them. That settles as soon as the
 * proxy has switched to the new slot (its next heartbeat) — not worth a
 * shared store for "online now".
 *
 * Only "Share where I am" is stored (user_preference.share_where, 0188): the
 * tracker reads everyone's switch at start and on every refresh, and is told
 * each change in this process (messages.set_share_where).
 */

let started: Promise<PresenceTracker> | null = null

async function companyMemberIds(): Promise<string[]> {
  const { dbMemberStore } = await import('$lib/server/members/db-store')
  return (await dbMemberStore.listMembers()).map((m) => m.id)
}

let shareStore: ShareWhereStore | null = null

/** The stored "Share where I am" switches (the app pool, outside any request scope). */
export async function shareWhereStore(): Promise<ShareWhereStore> {
  if (shareStore) return shareStore
  const [{ appSql, createScopedDrizzle }, { dbShareWhereStore }] = await Promise.all([
    import('$lib/server/db'),
    import('./share-where'),
  ])
  shareStore = dbShareWhereStore(createScopedDrizzle(appSql))
  return shareStore
}

/**
 * "In a call" is Calls' answer, through its port `calls.in-call` (plan/phase-module-releases.md §11),
 * looked up on every follow/reconcile until Calls' watcher is running. Calls switched off or not
 * loaded (`port_unavailable`): no call runs, so nobody is in one; any other failure is a failure.
 */
function callsWatcher(onChange: (inCall: Set<string>) => void): CallsInCallWatcher {
  let inner: CallsInCallWatcher | null = null
  const current = async (): Promise<CallsInCallWatcher | null> => {
    if (inner) return inner
    const [{ getPort }, { KernelError }] = await Promise.all([
      import('$lib/module-host/ports'),
      import('$lib/kernel/errors'),
    ])
    try {
      inner = (await (await getPort<CallsInCall>('calls.in-call')).watcher())(onChange)
      return inner
    } catch (err) {
      if (err instanceof KernelError && err.code === 'port_unavailable') return null
      throw err
    }
  }
  return {
    follow: async (memberIds) => {
      await (await current())?.follow(memberIds)
    },
    reconcile: async () => {
      await (await current())?.reconcile()
    },
  }
}

/** The process's tracker; following calls runs in the background (start.ts), so a heartbeat never waits for it. */
export function presence(): Promise<PresenceTracker> {
  started ??= (async () => {
    return startPresence({
      now: () => new Date(),
      watcher: callsWatcher,
      memberIds: companyMemberIds,
      shareWhereOff: async () => (await shareWhereStore()).offIds(),
      onError: (err) => console.error('[presence] following members / calls failed', err),
    })
  })().catch((err) => {
    started = null
    throw err
  })
  return started
}
