import type { OfficialModuleContext } from './module'

/**
 * The company as an official module may read it (plan/phase-module-repos.md R3): who owns it (the
 * account company-level AI calls are attributed to: its settings hold the company's AI provider and
 * model) and the language a person reads generated text in. Injected as `ctx.company`;
 * `companyOf(ctx)` reads it and fails loud where no host injected one.
 */
export type ModuleCompany = {
  /** The owner's user id; null while the company has no owner yet (then no provider, no model). */
  ownerId(): Promise<string | null>
  /**
   * The language a person reads generated text in (their preferred language, Settings; English
   * without a preference): a language code for `outputLanguageInstruction` / `assertOutputScript`.
   */
  outputLanguage(personId: string): Promise<string>
}

export type WithCompany = { company: ModuleCompany }

/** The company service of this module's context; throws when the host injected none. */
export function companyOf(ctx: OfficialModuleContext): ModuleCompany {
  const company = (ctx as OfficialModuleContext & Partial<WithCompany>).company
  if (!company) throw new Error(`module ${ctx.moduleId}: its context has no company service (the core's module host injects ctx.company)`)
  return company
}

// ── appended (brand on the SDK): the company logo ──────────────────────────────────────────────

/** The company logo (Settings → Company) as bytes and its image type. */
export type CompanyLogo = { bytes: Uint8Array; mime: string }

export type ModuleCompanyLogo = {
  /** The current logo; null when none is set. Throws when one is set but its file is missing (never a stand-in). */
  current(): Promise<CompanyLogo | null>
}

export type WithCompanyLogo = { companyLogo: ModuleCompanyLogo }

/** The company-logo service of this module's context; throws when the host injected none. */
export function companyLogoOf(ctx: OfficialModuleContext): ModuleCompanyLogo {
  const logo = (ctx as OfficialModuleContext & Partial<WithCompanyLogo>).companyLogo
  if (!logo) throw new Error(`module ${ctx.moduleId}: its context has no company logo service (the core's module host injects ctx.companyLogo)`)
  return logo
}
