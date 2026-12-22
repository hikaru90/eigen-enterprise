import type * as Sdk from '../../../contracts/sdk/official'
import { APP_VERSION } from '$lib/app-version'

/**
 * `ctx.traces` (contracts/sdk/official/box-traces.ts): what the traces module needs from the core to
 * show a company its own traces, on its own server; nothing sends them anywhere. The rows come from the core's own tables (and ee's update
 * journal), read here (src/lib/server/traces/source-reader.ts) on the app pool, so the module never
 * reads a core table; the vocabulary is the core's (src/lib/traces/enums.ts).
 */
export function officialBoxTraces(): Sdk.BoxTraceServices {
  return {
    vocabulary: async () => {
      const [e, { COWORKER_STOP_REASONS, COWORKER_TRIGGER_KINDS }] = await Promise.all([
        import('$lib/traces/enums'),
        import('$lib/server/db/coworkers.schema'),
      ])
      return {
        runKinds: e.RUN_KINDS,
        errorCodes: e.ERROR_CODES,
        logContexts: e.LOG_CONTEXTS,
        coworkerTriggerKinds: COWORKER_TRIGGER_KINDS,
        coworkerStopReasons: COWORKER_STOP_REASONS,
        jobTypes: e.JOB_TYPES,
        upgradeSteps: e.UPGRADE_STEPS,
        coreToolNames: e.CORE_TOOL_NAMES,
      }
    },
    read: async (source, after, until, limit) => {
      const [{ appSql, createScopedDrizzle }, { dbTraceSourceReader }, { upgradeTraceRows }] = await Promise.all([
        import('$lib/server/db'),
        import('$lib/server/traces/source-reader'),
        import('$lib/server/traces/upgrades'),
      ])
      return dbTraceSourceReader(createScopedDrizzle(appSql), upgradeTraceRows)(source, after, until, limit)
    },
    appVersion: () => APP_VERSION,
    companyOwner: async () => (await import('$lib/server/llm/company-provider')).companyOwnerId(),
    // Only the 1.x traces module had a pass to run (it sent batches to the makers): no such version may
    // start here. The SDK's shape keeps the method.
    provideTick: () => {
      throw new Error('ctx.traces.provideTick is gone: traces never leave this server, so there is no pass to run (install traces 2.0.0 or later)')
    },
  }
}

/**
 * `ctx.decisions` (contracts/sdk/official/decisions.ts): a module's Clef decision, on the kind the
 * core's catalog declared from the module's spec (modules/decision-kinds.ts), with no current judge.
 */
export function officialDecisions(): Sdk.ModuleDecisions {
  return {
    decide: async <I, C extends string>(spec: Sdk.DecisionKindSpec<I, C>, input: I, opts: { requestedBy: string }) => {
      const [{ DECISION_KINDS }, { decide }] = await Promise.all([
        import('../../../modules/decision-kinds'),
        import('$lib/server/decisions/decide'),
      ])
      const kind = DECISION_KINDS.get(spec.id)
      if (!kind || kind.module !== spec.module)
        throw new Error(`Decision kind "${spec.id}" of module ${spec.module} is not in the core's catalog (modules/decision-kinds.ts)`)
      const r = await decide(kind, input, { requestedBy: opts.requestedBy, judge: { none: true } })
      return r.outcome === 'decided' ? { outcome: 'decided' as const, choice: r.choice as C } : { outcome: r.outcome }
    },
    // Appended (calendar on the SDK): about a person, with Clef's distribution; a batch in one call.
    pick: async <I, C extends string>(spec: Sdk.DecisionKindSpecFull<I, C>, input: I, opts: Sdk.DecisionAbout) => {
      const [kind, { decide }] = await Promise.all([catalogKind(spec), import('$lib/server/decisions/decide')])
      return asPick<C>(await decide(kind, input, { requestedBy: opts.requestedBy, subjectUserId: opts.subjectUserId, judge: { none: true } }))
    },
    pickMany: async <I, C extends string>(spec: Sdk.DecisionKindSpecFull<I, C>, inputs: readonly I[], opts: Sdk.DecisionAbout) => {
      const [kind, { decideMany }] = await Promise.all([catalogKind(spec), import('$lib/server/decisions/decide')])
      const results = await decideMany(
        kind,
        inputs.map((input) => ({ input, subjectUserId: opts.subjectUserId })),
        { requestedBy: opts.requestedBy, judge: { none: true } },
      )
      return results.map((r) => asPick<C>(r))
    },
    pickEach: async <I, C extends string>(spec: Sdk.DecisionKindSpecFull<I, C>, items: readonly Sdk.DecisionItemAbout<I>[], opts: { requestedBy: string }) => {
      const [kind, { decideMany }] = await Promise.all([catalogKind(spec), import('$lib/server/decisions/decide')])
      const results = await decideMany(
        kind,
        items.map((item) => ({ input: item.input, subjectUserId: item.subjectUserId })),
        { requestedBy: opts.requestedBy, judge: { none: true } },
      )
      return results.map((r) => ({
        ...asPick<C>(r),
        decisionId: r.decisionId,
        // pending carries no Clef view (a person answers); decided/observed say whether Clef answered.
        jevAnswered: r.outcome === 'pending' ? true : r.clef !== null,
      }))
    },
  }
}

/** The core's kind for a module's spec (modules/decision-kinds.ts); a spec the catalog lacks fails loud. */
async function catalogKind<I, C extends string>(spec: Sdk.DecisionKindSpec<I, C>) {
  const { DECISION_KINDS } = await import('../../../modules/decision-kinds')
  const kind = DECISION_KINDS.get(spec.id)
  if (!kind || kind.module !== spec.module)
    throw new Error(`Decision kind "${spec.id}" of module ${spec.module} is not in the core's catalog (modules/decision-kinds.ts)`)
  return kind as unknown as import('$lib/server/decisions/kind').DecisionKind<I, C>
}

function asPick<C extends string>(r: { outcome: string; decisionId: string; choice?: unknown; distribution?: Record<string, number> | null; confidence?: number | null }): Sdk.ModuleDecisionPick<C> {
  if (r.outcome === 'decided') return { outcome: 'decided', choice: r.choice as C, distribution: r.distribution ?? null, confidence: r.confidence ?? null, decisionId: r.decisionId }
  return { outcome: r.outcome as 'pending' | 'observed' }
}
