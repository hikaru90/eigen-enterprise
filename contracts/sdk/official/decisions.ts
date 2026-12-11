import type { OfficialModuleContext } from './module'

/**
 * Decision kinds of an official module (plan/phase-company-brain.md §5; AGENTS.md "decision shape
 * picks the engine"): a closed-set question is a Jev question. The module declares its kind as a
 * plain spec next to its code; the core's catalog (modules/decision-kinds.ts) makes it a kind with
 * `defineDecisionKind` (which validates it at load) — the composition root, so a module never
 * imports the core. At run time the module asks through `decisionsOf(ctx).decide`, which the core's
 * module host injects as `ctx.decisions` (src/lib/module-host/official-sdk.ts officialDecisions).
 */

export type DecisionKindSpec<I, C extends string> = {
  /** `<module>.<name>`. */
  id: string
  /** The owning module (its id prefixes the kind id). */
  module: string
  title: string
  /** The question Jev is asked about the state. */
  instructions: string
  /** The closed set (at least two). */
  choices: readonly C[]
  /** The criterion for each choice: exactly the choices, none empty. */
  criteria: Record<C, string>
  /** `shadow` or `enforced`; changes only by a commit. */
  status: 'shadow' | 'enforced'
  /** Below this confidence an enforced decision asks a person (0 = never; above 0 is not offered to modules yet). */
  lowConfidence: 0
  /** What Jev reads. Sent to the model, never logged. */
  state: (input: I) => string
  /** What the decision log keeps of the input. Explicit per kind: there is no default. */
  logInput: (input: I) => Record<string, unknown>
  /**
   * Several inputs about one state, asked in one call (`decideMany`): the shared state and each
   * input's question. Without it the kind is decided one input at a time (`decide`).
   */
  batch?: {
    state: (input: I) => string
    question: (input: I) => string
  }
}

/** A decision's outcome as a module sees it: decided with a choice of the set, or not (pending / observed). */
export type ModuleDecisionResult<C extends string> = { outcome: 'decided'; choice: C } | { outcome: 'pending' | 'observed' }

export type ModuleDecisions = {
  /**
   * One Jev decision of a declared kind with no current judge (`judge: { none: true }`), its cost on
   * `requestedBy`. Throws when the core's catalog has no such kind of this module.
   */
  decide<I, C extends string>(kind: DecisionKindSpec<I, C>, input: I, opts: { requestedBy: string }): Promise<ModuleDecisionResult<C>>
  /**
   * Several inputs about one state in one Jev call (the kind declares `batch`), each with no current
   * judge, the cost on `requestedBy`; one result per input, in order. Throws as `decide` does, and
   * when the kind has no batch or the inputs are about different states.
   */
  decideMany<I, C extends string>(kind: DecisionKindSpec<I, C>, inputs: readonly I[], opts: { requestedBy: string }): Promise<ModuleDecisionResult<C>[]>
}

/** What the host adds to a module's context for this service. */
export type WithDecisions = { decisions: ModuleDecisions }

/** The decision service of this module's context; throws when the host injected none. */
export function decisionsOf(ctx: OfficialModuleContext): ModuleDecisions {
  const decisions = (ctx as OfficialModuleContext & Partial<WithDecisions>).decisions
  if (!decisions) throw new Error(`module ${ctx.moduleId}: its context has no decision service (the core's module host injects ctx.decisions)`)
  return decisions
}
