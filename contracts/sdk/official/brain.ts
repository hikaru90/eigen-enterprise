import type { OfficialModuleContext } from './module'

/**
 * A module's reports to the company brain (plan/phase-brain-wiki.md W1; website on the SDK): what it
 * shares with the brain (an upsert per item version, a delete when it goes) and its backfill
 * (brain.intake_backfill asks every module that provides one). The core's intake is the
 * implementation; `brainOf(ctx)` reads `ctx.brain` and fails loud where no host injected one. The
 * types are the core's (src/lib/server/brain/intake/types.ts; official-sdk.ts proves they are equal).
 *
 * Imports only SDK types: vendorable as is.
 */

export type BrainAudience = { kind: 'company' } | { kind: 'members'; userIds: string[] } | { kind: 'owner' }

/** Structured hints from the module about what the item is about (never parsed from its text). */
export type BrainEntityHints = { projectId?: string; userIds?: string[]; wikiSlug?: string }

export type BrainItem = {
  sourceModule: string
  /** One of the kinds the module declares in its manifest's `brain.kinds`. */
  sourceKind: string
  sourceId: string
  /** Monotonic per source item: same = no-op, lower = ignored. A non-negative safe integer. */
  version: number
  /** Who owns it; null = the company itself. */
  ownerUserId: string | null
  audience: BrainAudience
  title: string
  text: string
  occurredAt: Date
  /** Where a citation points: an app path or a URL. */
  ref: string
  entityHints?: BrainEntityHints
}

export type BrainItemKey = Pick<BrainItem, 'sourceModule' | 'sourceKind' | 'sourceId'>

export type BrainItemReport = { op: 'upsert'; item: BrainItem } | { op: 'delete'; key: BrainItemKey; version: number }

/** The host's service: one for every module, told which module asks (`brainOf(ctx)` binds it). */
export type ModuleBrainService = {
  /** Sends reports to the intake (validated there; a malformed report throws). */
  report(moduleId: string, reports: BrainItemReport | readonly BrainItemReport[]): Promise<unknown>
  /** The items of this module and kind the brain holds now, id → version. */
  liveVersions(moduleId: string, sourceKind: string): Promise<Map<string, number>>
  /** Provides the module's backfill (counts of reports sent, by kind); the returned function takes it back. */
  provideBackfill(moduleId: string, backfill: () => Promise<Record<string, number>>): () => void
}

/** The brain as one module uses it. */
export type ModuleBrain = {
  report(reports: BrainItemReport | readonly BrainItemReport[]): Promise<unknown>
  liveVersions(sourceKind: string): Promise<Map<string, number>>
  provideBackfill(backfill: () => Promise<Record<string, number>>): () => void
}

export type WithBrain = { brain: ModuleBrainService }

/** The brain service of this module's context, bound to the module; throws when the host injected none. */
export function brainOf(ctx: OfficialModuleContext): ModuleBrain {
  const brain = (ctx as OfficialModuleContext & Partial<WithBrain>).brain
  if (!brain) throw new Error(`module ${ctx.moduleId}: its context has no brain service (the core's module host injects ctx.brain)`)
  return {
    report: (reports) => brain.report(ctx.moduleId, reports),
    liveVersions: (sourceKind) => brain.liveVersions(ctx.moduleId, sourceKind),
    provideBackfill: (backfill) => brain.provideBackfill(ctx.moduleId, backfill),
  }
}
