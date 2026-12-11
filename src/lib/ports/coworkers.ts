/**
 * Ports AI co-workers provide (plan/phase-module-releases.md §11), and the co-worker shapes the
 * core reads (the org pages, the dashboard, Memory, Messages): types only. Co-workers publishes
 * them (modules/coworkers/published/ports.ts, byte copy in the SDK); the core re-exports that one
 * definition, so it compiles without importing the module. The checks below hold the inlined
 * unions equal to the core's own.
 */
import type { MemberRole } from '$lib/server/auth/roles'
import type { UserKind } from '$lib/server/db/auth.schema'
import type { CoworkerMemberRole, CoworkerUserKind } from '../../../contracts/sdk/official/published/coworkers/ports'

export type {
  AccountableHuman,
  CoworkerEventKind,
  CoworkerEventOutcome,
  CoworkerEventRouteOutcome,
  CoworkerNotice,
  CoworkerPresenceStatus,
  CoworkerRunEntry,
  CoworkerRunStatus,
  CoworkerStopReason,
  CoworkersDirectoryPort,
  CoworkersNoticesPort,
  CoworkersPresencePort,
  CoworkersTasksPort,
  CoworkerTaskEvent,
  CoworkerTriggerKind,
  CoworkerView,
  EventSubscriptionsView,
  OrgChartEntry,
  PresenceBoard,
} from '../../../contracts/sdk/official/published/coworkers/ports'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T
export type _CoworkersPublishedUnions = [Assert<Equal<CoworkerMemberRole, MemberRole>>, Assert<Equal<CoworkerUserKind, UserKind>>]
