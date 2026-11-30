import type { CoworkerPresenceStatus, TypingBoardPort } from './messages'
/**
 * Ports AI co-workers provide (plan/phase-module-releases.md §11), and the co-worker shapes the
 * core reads (the org pages, the dashboard, Memory, Messages): types only. modules/coworkers
 * re-exports them, so the core compiles against one definition without importing the module.
 *
 * The ports (each looked up at call time; `port_unavailable` while Co-workers is not loaded):
 * - `coworkers.directory`: a co-worker's role card (Memory's writer check).
 * - `coworkers.tasks`: a task given to a co-worker queues its turn; the delegation chain it carries.
 * - `coworkers.presence`: the co-workers' presence in Messages, from facts and Messages' typing board.
 * - `coworkers.notices`: "Needs you" rows for a person (the dashboard and the bell).
 */
import type { MemberRole } from '$lib/server/auth/roles'
import type { UserKind } from '$lib/server/db/auth.schema'
import type { CoworkerEventKind, CoworkerEventOutcome } from '$lib/server/db/coworker-events.schema'
import type { CoworkerRunStatus, CoworkerStopReason, CoworkerTriggerKind } from '$lib/server/db/coworkers.schema'
import type { CoworkerTaskEvent } from '$lib/server/memory/assigned-tasks/service'

export type AccountableHuman = {
  id: string
  name: string
  /** chain = the nearest person up the reports-to chain; owner = nobody human above, so the owner. */
  reason: 'chain' | 'owner'
}

export type CoworkerView = {
  id: string
  name: string
  email: string
  slug: string
  image: string | null
  title: string | null
  accountabilities: string[]
  lens: string
  /**
   * Its stored chat model pick (deprecated in the contract: show {@link modelLabel}). It runs on
   * the company's own key only; on eigenInference the pool's chat pick runs instead.
   */
  modelId: string
  /**
   * What its model shows as (wish 60bd7be2): "eigenInference" on eigenInference, where no model
   * is named to anyone ({@link presentCoworker}); the model id on the company's own key.
   */
  modelLabel: string
  enabled: boolean
  dailyCapUsd: number
  templateId: string | null
  reportsToUserId: string | null
  reportsToUserIds: string[]
  /** Null only for a removed co-worker (it is out of the chart). */
  accountableHuman: AccountableHuman | null
  accountableHumans: AccountableHuman[]
  agentId: string
  createdBy: string
  createdAt: string
  updatedAt: string
  removedAt: string | null
}

export type OrgChartEntry = {
  id: string
  name: string
  image: string | null
  kind: UserKind
  role: MemberRole
  title: string | null
  accountabilities: string[]
  reportsToUserId: string | null
  reportsToUserIds: string[]
  /** Co-workers only: the person they answer to (nearest human up the chain, else the owner). */
  accountableHuman: AccountableHuman | null
  /** Co-workers only: all nearest humans across reporting branches, else [owner]. */
  accountableHumans: AccountableHuman[]
  /** Co-workers only: whether it currently works. */
  enabled: boolean | null
}

export type EventSubscriptionsView = {
  userId: string
  /** Every kind of the closed set, on or off. */
  kinds: { kind: CoworkerEventKind; on: boolean }[]
  /** What became of the events it heard, by outcome: in the last hour and the last 24 hours. */
  lastHour: Record<CoworkerEventOutcome, number>
  lastDay: Record<CoworkerEventOutcome, number>
}

export type CoworkerRunEntry = {
  id: string
  triggerKind: CoworkerTriggerKind
  status: CoworkerRunStatus
  stopReason: CoworkerStopReason | null
  costUsd: number
  requestedByUserId: string | null
  conversationId: string | null
  threadRootId: string | null
  triggerMessageId: string | null
  /** The thread in Messages (`/messages?c=…&t=…`); null when hidden or not in a conversation. */
  threadUrl: string | null
  /** The assigned task an assignment run worked on; null when hidden or not a task. */
  taskId: string | null
  /** The task in Memory › Tasks; null when hidden or not a task. */
  taskUrl: string | null
  /** The rhythm a rhythm run is a slot of. */
  rhythmId: string | null
  /** The run happened in a conversation, or on a task, this reader may not see. */
  hidden: boolean
  triggeredAt: string
  startedAt: string | null
  endedAt: string | null
  error: string | null
}

export type CoworkerNotice = {
  run: CoworkerRunEntry
  coworker: { id: string; name: string }
  /** When the notice was made (the run's end). */
  at: string
  /** Where to look: the post or the task when the reader may see it, else the co-worker's profile (its run log). */
  href: string
}

/** `coworkers.directory`. */
export type CoworkersDirectoryPort = {
  /** A co-worker's role card (removed ones included); rejects (not_found) for anyone else. */
  get(userId: string): Promise<CoworkerView>
}

/** `coworkers.tasks`: Memory's assigned tasks hand a co-worker its work through it. */
export type CoworkersTasksPort = {
  /** Queues (and starts in this process) the co-worker's turn on a task given to it, or commented on. */
  work(e: CoworkerTaskEvent): Promise<void>
  /** The delegation chain a task for a co-worker carries; refuses a hand-off past the limit or in a loop. */
  delegation(assigner: { id: string; kind: 'human' | 'coworker' }, assigneeId: string): Promise<string[]>
}

/** The typing board Messages passes (a co-worker writing is busy). */
export type PresenceBoard = Pick<TypingBoardPort, 'busy' | 'subscribe'>

/** `coworkers.presence`: what Messages shows for each co-worker. */
export type CoworkersPresencePort = {
  /** Each co-worker's status by user id (absent: removed). */
  statuses(board: PresenceBoard): Promise<Map<string, CoworkerPresenceStatus>>
  /** Called when a status may have changed; returns the unsubscribe. */
  subscribe(board: PresenceBoard, onChange: () => void): () => void
}

/** `coworkers.notices`. */
export type CoworkersNoticesPort = {
  /** The person's open "Needs you" notices of finished or stopped co-worker runs. */
  needsYou(userId: string): Promise<CoworkerNotice[]>
}
