import type { MemberRole } from './auth'
import type { RegistryCall } from './module'

/**
 * The server side of an official module's pages (plan/phase-module-repos.md R3, wave 3b). Route files
 * (`+page.server.ts`, `+layout.server.ts`, `+server.ts`) get a request event, not a module context,
 * so what they need from the core is bound here by the core's module host, on globalThis under a
 * versioned symbol (like host.ts): who the signed-in person is, running a registry tool as them
 * (a page is a client of the module's tools, never a side door), and the one error shape
 * (`<ErrorNotice>` in the UI kit shows it). Unbound = loud failure, never a default.
 *
 * Imports only SDK types: vendorable as is.
 */

export const PAGE_HOST_FORMAT = 'eigen.official-sdk.pages/1'
const KEY = Symbol.for(PAGE_HOST_FORMAT)

/** The signed-in member of a request. */
export type PageMember = {
  id: string
  role: MemberRole
  /** Kernel roles: what they may do as themselves. */
  roles: string[]
  /** Owner or admin. */
  admin: boolean
}

/** What an agent needs to pick a failure up (the core's AgentReport). */
export type PageAgentReport = {
  attempted: string
  tool?: string
  input?: unknown
  code?: string
  details?: unknown
  cause?: string
  nextSteps: string[]
}

/** The wire shape of an error a person sees: `fail(400, { ...report })`, `xError: PageErrorReport | null`. */
export type PageErrorReport = { error: string; agent: PageAgentReport }

export type PageReportContext = {
  /** What the person was doing, in words. */
  attempted: string
  tool?: string
  /** The tool input; redacted by the host before it is kept. */
  input?: unknown
  plain?: (err: unknown) => string
  nextSteps?: string[]
}

export type PageHost = {
  /** The member a signed-in user id is; null when they are not a member of this company. */
  member(userId: string): Promise<PageMember | null>
  /** Runs a registry tool as the caller (permission, approval, audit as for any call). */
  run(tool: string, input: unknown, call: RegistryCall): Promise<unknown>
  /** The one error shape, from a caught error (secrets redacted). */
  errorReport(err: unknown, ctx: PageReportContext): PageErrorReport
}

/** Installs the page host (the core at module load). Replaces an earlier one. */
export function bindPageHost(host: PageHost): void {
  ;(globalThis as Record<symbol, unknown>)[KEY] = host
}

/** The bound page host; throws when none is bound (a page run outside the core). */
export function pageHost(): PageHost {
  const host = (globalThis as Record<symbol, unknown>)[KEY] as PageHost | undefined
  if (!host) throw new Error(`${PAGE_HOST_FORMAT}: no page host is bound — official module pages run inside the core's module host`)
  return host
}

/**
 * Appended (contribute on the SDK): the error shape of a refusal that is not an exception (a form value
 * the page itself refuses), the core's refusalReport. Bound beside the page host, under its own key,
 * so a page host bound by an older core still type-checks; unbound = loud failure.
 */
export type PageRefusalHost = {
  refusalReport(error: string, ctx: Omit<PageReportContext, 'plain'> & { cause?: string }): PageErrorReport
}

const REFUSAL_KEY = Symbol.for(`${PAGE_HOST_FORMAT}#refusal`)

export function bindPageRefusalHost(host: PageRefusalHost): void {
  ;(globalThis as Record<symbol, unknown>)[REFUSAL_KEY] = host
}

export function pageRefusalHost(): PageRefusalHost {
  const host = (globalThis as Record<symbol, unknown>)[REFUSAL_KEY] as PageRefusalHost | undefined
  if (!host) throw new Error(`${PAGE_HOST_FORMAT}: no refusal host is bound — official module pages run inside the core's module host`)
  return host
}
