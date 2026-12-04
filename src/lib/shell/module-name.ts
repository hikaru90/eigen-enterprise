import { m } from '$lib/paraglide/messages.js'

/**
 * A module's name in the reader's language (wish d43077fa: no Denglisch in
 * the German nav — Nachrichten, Kalender, Ablage, Webseite, Zusammenfassung).
 * The manifest's `name` is English and written once; the shell shows this.
 * A module without a key here (a company's own module) shows its manifest name.
 */
const MODULE_NAMES: Readonly<Record<string, () => string>> = {
  messages: () => m.module_name_messages(),
  calls: () => m.module_name_calls(),
  calendar: () => m.module_name_calendar(),
  website: () => m.module_name_website(),
  email: () => m.module_name_email(),
  drive: () => m.module_name_drive(),
  recap: () => m.module_name_recap(),
  contacts: () => m.module_name_contacts(),
  brand: () => m.module_name_brand(),
  memory: () => m.module_name_memory(),
  members: () => m.module_name_members(),
  domains: () => m.module_name_domains(),
  coworkers: () => m.module_name_coworkers(),
  contribute: () => m.module_name_contribute(),
  repos: () => m.module_name_repos(),
  traces: () => m.module_name_traces(),
  'company-modules': () => m.module_name_company_modules(),
  demo: () => m.module_name_demo(),
}

export function moduleName(id: string, fallback: string): string {
  return MODULE_NAMES[id]?.() ?? fallback
}
