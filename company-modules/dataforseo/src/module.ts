import type { ModuleDataApi, ToolHandler } from '../vendor/eigen-sdk/module-runtime.ts'
import type { Store } from './store.ts'
import { credentialsFrom, dataForSeoClient, type Fetch } from './api.ts'
import { gateway } from './gateway.ts'
import { runner, type Runner } from './runner.ts'
import { readSettings } from './settings.ts'
import { moduleTools } from './tools.ts'

/** Wires the module: one store, the DataForSEO client over `fetch`, the guard, jobs, runner and tools. */
export function buildModule(deps: {
  store: Store
  fetch: Fetch
  env: Record<string, string | undefined>
  /** The module's data.* (the kernel session's, for background work). */
  data: () => ModuleDataApi
  now?: () => Date
  log?: (line: string) => void
}): { tools: Record<string, ToolHandler>; runner: Runner } {
  const now = deps.now ?? (() => new Date())
  const settings = () => readSettings(deps.data())
  const client = dataForSeoClient(() => credentialsFrom(deps.env), deps.fetch)
  const gw = gateway({ client, store: deps.store, settings, now })
  const run = runner({ store: deps.store, gateway: gw, settings, now, data: deps.data, log: deps.log ?? ((l) => console.error(l)) })
  return { tools: moduleTools({ store: deps.store, runner: run, now }), runner: run }
}
