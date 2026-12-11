import type { OfficialModuleContext } from './module'
import type {
  BoughtDomain,
  HostCertificate,
  HostedAddress,
  HttpsChange,
  Shows,
  ShowsTarget,
  TargetChange,
} from './published/domains/domains'
import type { ToolContext } from './tools'

/**
 * The company's server as an official module reaches it (wave 4a, plan/phase-module-repos.md, group
 * X "ee / substrate"): ee (its status, what each hostname shows, certificates; Caddy is ee's) and the
 * control plane's domains service. The core's module host injects both as `ctx.hosting` and
 * `ctx.registrar` (src/lib/module-host/official-sdk.ts); `hostingOf(ctx)` / `registrarOf(ctx)` read
 * them and fail loud where no host injected one. A module never talks to ee's socket or the control
 * plane itself: the host holds the socket, the per-box token and the one hostname-target rule
 * (`setTarget` & co. are the same functions the website's tools use).
 *
 * Imports only SDK types: vendorable as is.
 */

/** ee's status, as far as a module reads it (the core's EeStatus has more; the host proves it fits). */
export type HostingStatus = {
  settings: {
    consoleHost: string
    publicHost: string | null
    /** rtc.<console host> → livekit while calls run; null otherwise. */
    callsHost: string | null
  }
  /** The company's free address on our cloud; null = none. */
  hostedAddress: HostedAddress | null
  /** allowHttp: the host also answers unencrypted; absent = http redirects to https. */
  routes: Array<{ host: string; workload: string; allowHttp?: true }>
  certificates: HostCertificate[]
  /** Managed box: the domain claims with their TXT; null = not managed / nothing received yet. */
  claims: Array<{ host: string; verified: boolean; txtName: string; txtValue: string }> | null
  workloads: Array<{ name: string; tier: 'system' | 'module' | 'app' }>
}

/**
 * Which of the host's failures an error is (the host's own classes; a module bundle does not share
 * them, so the host classifies): `unavailable` = not running under ee; `server` = ee refused or
 * failed (`status` is its HTTP status); `target` = a plain sentence about a hostname change;
 * `registrar` = the control plane's domains service refused or failed. null for anything else.
 */
export type HostingFailure =
  | { kind: 'unavailable' }
  | { kind: 'server'; status: number }
  | { kind: 'target' }
  | { kind: 'registrar'; status: number }
  | null

export type ModuleHosting = {
  /** ee's status. Throws the host's `unavailable` failure where this copy runs without ee. */
  status(): Promise<HostingStatus>
  /** What ee serves on a host, read from its settings and routes. */
  showsOf(status: HostingStatus, host: string): Shows
  /** HTTPS only (true), HTTP as well (false), or null when ee does not serve the host. */
  httpsOnlyOf(status: HostingStatus, host: string): boolean | null
  /** Points a host at a target; the answer says what it showed before. `author` from requireHuman. */
  setTarget(i: { host: string; shows: ShowsTarget; author: string }): Promise<TargetChange>
  /** Takes a host off the server (the console and calls hosts are refused). */
  removeTarget(i: { host: string; author: string }): Promise<TargetChange>
  setHttpsOnly(i: { host: string; httpsOnly: boolean; author: string }): Promise<HttpsChange>
  /** Asks ee to try a host's certificate again now. */
  retryCertificate(host: string, author: string): Promise<{ host: string; reloaded: true }>
  /**
   * Tools that change the server are a human's own act (D11): returns the commit author for ee,
   * refuses anyone else (`permission_denied`) naming the page a person does it from.
   */
  requireHuman(ctx: ToolContext, tool: string, where?: string): string
  /** The host's `target` failure: a plain sentence the person reads (detail in `cause`). */
  targetError(message: string, options?: { cause?: unknown }): Error
  /** Which host failure an error is (see HostingFailure). */
  failureOf(err: unknown): HostingFailure
}

/** The registrant form's prefill: what the core knows about the company and the person buying. */
export type RegistrantDefaults = {
  firstName: string
  lastName: string
  organization: string
  email: string
}

/** The signed-in person, as a page has them (`locals.user`). */
export type RegistrantPerson = {
  email: string
  name?: string | null
  firstName?: string | null
  lastName?: string | null
}

/** Domains bought through eigenEnterprise (the control plane's domains API, a per-box token). */
export type ModuleRegistrar = {
  /** Whether this box buys domains through eigenEnterprise; throws on a partial configuration. */
  configured(): boolean
  /** The domains bought; [] where this box cannot buy (not configured). */
  bought(): Promise<BoughtDomain[]>
  /** The registrant form's prefill for this person. */
  registrantDefaults(person: RegistrantPerson): Promise<RegistrantDefaults>
}

/** What the host adds to a module's context for these services. */
export type WithHosting = { hosting: ModuleHosting; registrar: ModuleRegistrar }

/** The hosting service of this module's context; throws when the host injected none. */
export function hostingOf(ctx: OfficialModuleContext): ModuleHosting {
  const hosting = (ctx as OfficialModuleContext & Partial<WithHosting>).hosting
  if (!hosting)
    throw new Error(`module ${ctx.moduleId}: its context has no hosting service (the core's module host injects ctx.hosting)`)
  return hosting
}

/** The registrar service of this module's context; throws when the host injected none. */
export function registrarOf(ctx: OfficialModuleContext): ModuleRegistrar {
  const registrar = (ctx as OfficialModuleContext & Partial<WithHosting>).registrar
  if (!registrar)
    throw new Error(`module ${ctx.moduleId}: its context has no registrar service (the core's module host injects ctx.registrar)`)
  return registrar
}
