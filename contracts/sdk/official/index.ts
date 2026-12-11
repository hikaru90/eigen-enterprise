/**
 * The official-module SDK (plan/phase-module-repos.md §2, R1–R5): the only thing an official module
 * imports from the core. Types and thin values; the core's module host injects every implementation
 * (src/lib/module-host/official-sdk.ts). A module in this repo imports it by relative path
 * (`../../contracts/sdk/official`), a module in its own repo from `vendor/eigen-sdk/official`.
 * The module build bundles these files into the module (they import only `zod`/`postgres` types and
 * each other), so they need no host-surface entry.
 *
 * Groups: module (definition + context), tools (descriptors, principals, errors), events, data, lifecycle,
 * people, llm, push, i18n, ports (+ published port types), dashboard (contributions), host binding.
 */
export * from './module'
export * from './tools'
export * from './events'
export * from './data'
export * from './lifecycle'
export * from './people'
export * from './llm'
export * from './push'
export * from './i18n'
export * from './ports'
export * from './dashboard'
export { bindOfficialHost, officialHost, OFFICIAL_HOST_FORMAT, type OfficialHost } from './host'
export * from './auth'
export * from './oauth'
export * from './pages'
export * from './shell'
// Wave 3a (the makers' hub modules): route types, hub services, the trace / contribute wires, the OAuth relay.
export * from './routes'
export * from './hub'
export * from './trace-wire'
export * from './contribute-wire'
export * from './oauth-relay'
export type { StatsGroup, StatsRow, HubStats } from './published/trace-hub/stats'
export { STATS_GROUPS } from './published/trace-hub/stats'
export * from './published/contribute-hub/wire'

// The module hub (plan/phase-upgrades-u2.md §6–§7): byte copies of the U2 contracts (./u2; official-sdk.spec
// checks them against contracts/), the box ↔ hub wire, and the hub's host services.
export * from './u2/module-bundle'
export * from './u2/module-manifest'
export * from './u2/module-receipt'
export * from './u2/module-workload'
export { scanSecrets } from './u2/oss-operator-secret-keys.mjs'
export * from './module-hub-wire'
export * from './module-hub'
