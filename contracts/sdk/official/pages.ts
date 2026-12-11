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

// ── appended (repos on the SDK): refusals and reading an error on the page ────────────────────

/**
 * The page host's refusal report (the core's refusalReport): a request the page refuses before any
 * tool or service ran (a malformed form field) — the sentence a person reads, and for the agent what
 * was attempted and why (`cause`). The core binds it with the page host (official-sdk.ts
 * bindCorePageHostWithRefusals); a host without it fails loud.
 */
export type PageRefusals = {
  refusalReport(error: string, ctx: Omit<PageReportContext, 'plain'> & { cause?: string }): PageErrorReport
}

/** A refusal in the one error shape (see PageRefusals); throws when the bound page host has none. */
export function pageRefusal(error: string, ctx: Omit<PageReportContext, 'plain'> & { cause?: string }): PageErrorReport {
  const host = pageHost() as PageHost & Partial<PageRefusals>
  if (typeof host.refusalReport !== 'function')
    throw new Error(`${PAGE_HOST_FORMAT}: the bound page host has no refusalReport (a core from before repos moved onto the SDK)`)
  return host.refusalReport(error, ctx)
}

/** An error as a page shows it: the sentence, and the agent report when the server sent one (the core's ShownError). */
export type PageShownError = { error: string; agent: PageAgentReport | null }

function isPageAgentReport(v: unknown): v is PageAgentReport {
  if (!v || typeof v !== 'object') return false
  const a = v as Record<string, unknown>
  return typeof a.attempted === 'string' && Array.isArray(a.nextSteps)
}

/**
 * The error half of an action or JSON answer (`{ error, agent }`), read on the client (the core's
 * shownErrorOf): null when there is no error sentence; `agent` null when it is missing or not a report.
 */
export function shownErrorOf(d: unknown): PageShownError | null {
  if (!d || typeof d !== 'object') return null
  const o = d as Record<string, unknown>
  if (typeof o.error !== 'string' || o.error === '') return null
  return { error: o.error, agent: isPageAgentReport(o.agent) ? o.agent : null }
}
