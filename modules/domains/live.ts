import {
  EMAIL_MAIL_DOMAINS_PORT,
  hostingOf,
  registrarOf,
  type EmailMailDomains,
  type ModuleHosting,
  type ModuleRegistrar,
  type OfficialModuleContext,
} from 'eigen-sdk/official'

/**
 * The domains module's live wiring (plan/phase-module-releases.md §10, §11): the module context the
 * module host binds (official.ts), Email's port `email.mail-domains` looked up at call time, the
 * company's server (ctx.hosting: ee) and the domains bought through eigenEnterprise (ctx.registrar).
 * Its page's server files read them here.
 */
let context: OfficialModuleContext | null = null

export function bindDomainsContext(ctx: OfficialModuleContext): void {
  context = ctx
}

function ctx(): OfficialModuleContext {
  if (!context)
    throw new Error('Domains is not loaded: its module context is bound when the module host registers it (official.ts)')
  return context
}

/** Email's mail domains and sending mode (port email.mail-domains), resolved on every call. */
export const mailDomains = (): Promise<EmailMailDomains> => ctx().ports.get<EmailMailDomains>(EMAIL_MAIL_DOMAINS_PORT)

/** The company's server (ee): status, what each hostname shows, certificates. */
export const hosting = (): ModuleHosting => hostingOf(ctx())

/** Domains bought through eigenEnterprise; a box without the domains service (EE_DOMAINS_* unset) has none. */
export const registrar = (): ModuleRegistrar => registrarOf(ctx())
