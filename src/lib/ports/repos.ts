/**
 * Ports GitHub repos provides (plan/phase-module-releases.md §11): types only.
 *
 * `repos.connected`: the synced repos, for the orchestrator's "Connected GitHub repos" block
 * (plan/github-drive.md §6). Its provider being switched off makes the port unavailable.
 */

export type ConnectedRepoBrief = {
  fullName: string
  lastPushAt: Date | null
  openPulls: number
  /** First sentence of the assistant's summary; null without one. */
  summary: string | null
  /** The summary exists but its latest update failed or found no model. */
  summaryStale: boolean
  driveFolderId: string | null
}

export type ReposConnectedPort = {
  /** Repos that have synced (at most BRIEFS_MAX, most recently pushed first). */
  list(): Promise<ConnectedRepoBrief[]>
}
