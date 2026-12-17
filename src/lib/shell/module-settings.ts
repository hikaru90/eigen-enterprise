/**
 * Per-module settings slots: where a module's settings live. A module fills
 * its slot here with links to the settings surfaces that already exist; the
 * module page renders whatever the slot holds. A module with no slot simply
 * has no settings yet (shown as such, never invented).
 */

import type { Pathname } from '$app/types'
import { m } from '$lib/paraglide/messages.js'

export type ModuleSettingsLink = { label: string; href: Pathname; text: string }
/** A built-in panel the module page renders under the links. Email has its own area (/m/email). */
export type ModuleSettingsPanel = 'website-activity'
export type ModuleSettingsSlot = {
  links: ModuleSettingsLink[]
  note?: string
  panel?: ModuleSettingsPanel
}

/** A link whose words are read in the current locale each time (Paraglide getters). */
const link = (href: Pathname, label: () => string, text: () => string): ModuleSettingsLink => ({
  get label() {
    return label()
  },
  href,
  get text() {
    return text()
  },
})

const slots: Record<string, ModuleSettingsSlot> = {
  brand: {
    links: [link('/brand', () => m.module_settings_brand_studio(), () => m.module_settings_brand_studio_text())],
  },
  website: {
    links: [
      link('/m/website', () => m.module_settings_website_repos(), () => m.module_settings_website_repos_text()),
      link('/m/website/settings', () => m.module_settings_website_settings(), () => m.module_settings_website_settings_text()),
    ],
    panel: 'website-activity',
  },
}

export function moduleSettingsSlot(moduleId: string): ModuleSettingsSlot | null {
  return slots[moduleId] ?? null
}
