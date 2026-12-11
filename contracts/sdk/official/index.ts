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
// Appended (repos on the SDK): GitHub, legacy keys, the company, JSON model answers, the output
// language rule, Drive's source-writer port types.
export * from './github'
export * from './keys'
export * from './company'
export * from './llm-json'
export * from './output-language'
export * from './drive-source'
export * from './redact-for-log'
