import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

type In = { locale?: Locale }

/**
 * A module's name in the reader's language (wish d43077fa: no Denglisch in
 * the German nav — Nachrichten, Kalender, Ablage, Webseite, Zusammenfassung).
 * The manifest's `name` is English and written once; the shell shows this.
 * A module without a key here (a company's own module) shows its manifest name.
 */
const MODULE_NAMES: Readonly<Record<string, (o: In) => string>> = {
  messages: (o) => m.module_name_messages({}, o),
  calls: (o) => m.module_name_calls({}, o),
  calendar: (o) => m.module_name_calendar({}, o),
  website: (o) => m.module_name_website({}, o),
  email: (o) => m.module_name_email({}, o),
  drive: (o) => m.module_name_drive({}, o),
  recap: (o) => m.module_name_recap({}, o),
  contacts: (o) => m.module_name_contacts({}, o),
  'business-ledger': (o) => m.nav_company_ledger({}, o),
  brand: (o) => m.module_name_brand({}, o),
  memory: (o) => m.module_name_memory({}, o),
  members: (o) => m.module_name_members({}, o),
  domains: (o) => m.module_name_domains({}, o),
  coworkers: (o) => m.module_name_coworkers({}, o),
  contribute: (o) => m.module_name_contribute({}, o),
  repos: (o) => m.module_name_repos({}, o),
  traces: (o) => m.module_name_traces({}, o),
  'company-modules': (o) => m.module_name_company_modules({}, o),
  demo: (o) => m.module_name_demo({}, o),
}

/** `locale` names a language other than the ambient one (quick search reads the caller's on the server). */
export function moduleName(id: string, fallback: string, locale?: Locale): string {
  return MODULE_NAMES[id]?.(locale ? { locale } : {}) ?? fallback
}
