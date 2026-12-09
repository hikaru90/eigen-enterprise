import type postgres from 'postgres'
import type { WiredKernel } from '$lib/kernel/wiring'
import { bindPortActivations, portAccess, type PortAccess } from './ports'

/**
 * The kernel an official module is loaded into (as core module wiring sees it): what the loader
 * and the from-source registration are given.
 */
export type OfficialToolContext = Pick<
  WiredKernel,
  'registry' | 'modules' | 'activations' | 'eventSink' | 'approvals'
>

/**
 * What `tools(ctx)`, `ports(ctx)` and `start(ctx)` of an official module receive
 * (plan/phase-module-releases.md §11; contract `OfficialModuleContext`): the kernel plus `ports`,
 * whose `get` resolves at call time, plus `db()`: the module's own connection, its login role on
 * its own schema mod_<id> (plan/phase-module-tables.md). Call it where the query runs; it throws
 * in a process that runs modules from source without a database (the CLI, specs).
 */
export type OfficialModuleContext = OfficialToolContext & {
  ports: PortAccess
  db: () => postgres.Sql
}

/** The kernel part of a module's context; binds its activation store for ports and embeds. */
export function officialModuleContext(
  kernel: OfficialToolContext,
): Omit<OfficialModuleContext, 'db'> {
  bindPortActivations(kernel.activations)
  return {
    registry: kernel.registry,
    modules: kernel.modules,
    activations: kernel.activations,
    eventSink: kernel.eventSink,
    approvals: kernel.approvals,
    ports: portAccess(kernel.activations),
  }
}
