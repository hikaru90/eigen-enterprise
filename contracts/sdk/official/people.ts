import type { Locale } from './i18n'

/**
 * The company's people as an official module may read them (plan/phase-module-repos.md,
 * "auth/principals"): observations only (who is a member, their roles, their own settings).
 */
export type ModuleMember = {
  id: string
  name: string
  /** Kernel roles (admin, member, …), as a tool call's principal carries them. */
  roles: string[]
}

export type ModulePeople = {
  /** Every human member of the company (AI co-workers are not people). */
  members(): Promise<ModuleMember[]>
  /** The person's own time zone (Settings → Notifications), null when they set none. */
  timeZone(personId: string): Promise<string | null>
  /** The language the person sees the app in. */
  uiLocale(personId: string): Promise<Locale>
  /** Runs `fn` inside the person's row-level-security scope (a background job acting for them). */
  asPerson<T>(personId: string, fn: () => Promise<T>): Promise<T>
}
