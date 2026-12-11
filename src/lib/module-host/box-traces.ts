import type * as Sdk from '../../../contracts/sdk/official'
import { APP_VERSION } from '$lib/app-version'
import { provideModuleTick } from '$lib/server/job-queue/module-ticks'

/**
 * `ctx.traces` (contracts/sdk/official/box-traces.ts): what the traces module needs from the core to
 * export the box's own trace rows. The rows come from the core's own tables (and ee's update
 * journal), read here (src/lib/server/traces/source-reader.ts) on the app pool, so the module never
 * reads a core table; the vocabulary is the core's (src/lib/traces/enums.ts). The tick is the
 * `traces` module tick the dev/e2e harness also runs (api/e2e/harness/traces-tick).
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
    provideTick: (tick) => provideModuleTick('traces', tick),
  }
}

/**
 * `ctx.decisions` (contracts/sdk/official/decisions.ts): a module's Jev decision, on the kind the
 * core's catalog declared from the module's spec (modules/decision-kinds.ts), with no current judge.
 */
export function officialDecisions(): Sdk.ModuleDecisions & Sdk.ModuleBatchDecisions {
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
    // Brand on the SDK (appended): a batch kind's inputs in one Jev call each chunk, with Jev's confidence.
    decideMany: async <I, C extends string>(spec: Sdk.BatchDecisionKindSpec<I, C>, inputs: readonly I[], opts: { requestedBy: string }) => {
      const [{ DECISION_KINDS }, { decideMany }] = await Promise.all([
        import('../../../modules/decision-kinds'),
        import('$lib/server/decisions/decide'),
      ])
      const kind = DECISION_KINDS.get(spec.id)
      if (!kind || kind.module !== spec.module)
        throw new Error(`Decision kind "${spec.id}" of module ${spec.module} is not in the core's catalog (modules/decision-kinds.ts)`)
      const results = await decideMany(kind, inputs.map((input) => ({ input })), { requestedBy: opts.requestedBy, judge: { none: true } })
      return results.map((r) =>
        r.outcome === 'decided'
          ? { outcome: 'decided' as const, choice: r.choice as C, confidence: r.confidence, distribution: r.distribution }
          : { outcome: r.outcome },
      )
    },
  }
}
