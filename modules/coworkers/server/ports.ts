import type { CoworkersDirectoryPort, CoworkersNoticesPort, CoworkersPresencePort, CoworkersTasksPort } from '$lib/ports/coworkers'
import { onCoworkersChanged } from './changes'

/**
 * The ports AI co-workers give the core (plan/phase-module-releases.md §11; types in
 * $lib/ports/coworkers): lazy, so providing them touches no database.
 */

/** `coworkers.directory`: Memory's writer check reads a co-worker's role card. */
export const coworkersDirectory = (): CoworkersDirectoryPort => ({
  get: async (userId) => (await import('./index')).getCoworker(userId),
})

/** `coworkers.tasks`: a task given to a co-worker queues its turn in this process. */
export const coworkersTasks = (): CoworkersTasksPort => ({
  work: async (e) => (await import('./task-work')).liveCoworkerTaskWork(e),
  delegation: async (assigner, assigneeId) => (await import('./task-work')).liveCoworkerDelegation(assigner, assigneeId),
})

/** `coworkers.presence`: from facts and the typing board Messages passes. */
export const coworkersPresence = (): CoworkersPresencePort => ({
  statuses: async (board) => (await (await import('./presence')).liveCoworkerPresence(board)).statuses(),
  subscribe: (board, onChange) => {
    const a = board.subscribe(() => onChange())
    const b = onCoworkersChanged(onChange)
    return () => {
      a()
      b()
    }
  },
})

/** `coworkers.notices`: a person's "Needs you" rows (the dashboard and the bell). */
export const coworkersNotices = (): CoworkersNoticesPort => ({
  needsYou: async (userId) => {
    const [{ needsYouNotices }, { liveNoticeDeps }] = await Promise.all([import('./notices'), import('./rhythm-live')])
    return needsYouNotices(await liveNoticeDeps(), userId)
  },
})
