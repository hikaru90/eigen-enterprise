/**
 * The one settings sub-navigation (phase-cohesion rule 3): only what belongs
 * to the whole company. Module settings live on their module's page. Which
 * sections someone sees comes from their capability set (the same rules the
 * section pages guard with), so no tab leads to a 403.
 */

import type { Pathname } from '$app/types'
import { canOpen, type Capabilities } from '$lib/access/capabilities'
import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

/** Message options: a locale other than the ambient one (quick search names sections in the caller's). */
type In = { locale?: Locale }

/** Where a section sits in the settings sidebar: about you, about the company, about its server. */
export type SettingsGroup = 'you' | 'company' | 'server'

export const SETTINGS_GROUPS: readonly SettingsGroup[] = ['you', 'company', 'server']

export type SettingsSection = {
  id: string
  name: string
  group: SettingsGroup
  /** The name in a given language (search.quick, read on the server in the caller's UI language). */
  nameIn: (locale: Locale) => string
  href: Pathname
}

/** A section whose name is read in the current locale each time (Paraglide), not frozen at import. */
const section = (id: string, name: (o: In) => string, href: Pathname, group: SettingsGroup): SettingsSection => ({
  id,
  group,
  get name() {
    return name({})
  },
  nameIn: (locale: Locale) => name({ locale }),
  href,
})

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  section('account', (o) => m.settings_section_account({}, o), '/settings', 'you'),
  // Company, Members & invites, Org chart and Co-workers are the Company entry's
  // tabs now (Contribute 0e10c045) — same pages, same addresses: $lib/shell/company-nav.
  // The company's domains: bought through eigenEnterprise or connected (plan/managed-domains.md) — owner and admins.
  section('domains', (o) => m.settings_section_domains({}, o), '/settings/domains', 'company'),
  section('llm', (o) => m.settings_section_llm({}, o), '/settings/llm', 'company'),
  // Where the AI money goes: the company's for owner and admins, a member's own for a member (f869112e).
  section('ai-usage', (o) => m.settings_section_ai_usage({}, o), '/settings/ai-usage', 'company'),
  section('passkeys', (o) => m.settings_section_passkeys({}, o), '/settings/passkeys', 'you'),
  // The passwords and keys kept for a person (the assistant and AI providers see only their references).
  section('secrets', (o) => m.settings_section_secrets({}, o), '/settings/secrets', 'you'),
  // How the assistant and the co-workers do certain kinds of work: everyone's own, and the company's.
  section('skills', (o) => m.settings_section_skills({}, o), '/settings/skills', 'you'),
  section('api-keys', (o) => m.settings_section_api_keys({}, o), '/settings/api-keys', 'company'),
  // No Company brain link (Contribute 86953958, 2026-12-03): the Ask bar's brain icon is the way
  // to the company brain; /m/memory/settings itself is unchanged. No Brand link either
  // (Contribute 8a2ddc1d): Brand is a sidebar entry of its own ($lib/shell/nav).
  // No Approval-mode section (owner, 2026-11-27, Contribute a8494cc2): the one
  // approval-mode control lives under the chat composer — a second settings page
  // for the same dropdown was removed, not moved.
  // Every plugin, on or off, and the switch (owner, 2026-11-12) — owner and admins.
  section('modules', (o) => m.settings_section_plugins({}, o), '/settings/modules', 'company'),
  // Read-only checks of this company's own server — owner and admins.
  section('security', (o) => m.settings_section_security({}, o), '/settings/security', 'server'),
  // Updating eigenEnterprise on this server (ee does it) — owner and admins.
  section('updates', (o) => m.settings_section_updates({}, o), '/settings/updates', 'server'),
  // What this server sends to eigenEnterprise Cloud, exactly (owner 2026-12-28) — owner and admins.
  section('cloud-report', (o) => m.settings_section_cloud_report({}, o), '/settings/cloud-report', 'server'),
  // Where Drive keeps its files: this server's disk or an S3 bucket (plan/phase-drive-storage.md) — owner and admins.
  section('drive-storage', (o) => m.settings_section_drive_storage({}, o), '/settings/drive-storage', 'company'),
  // Where the co-workers' browser is signed in, with sign-out — owner and admins.
  section('browser', (o) => m.settings_section_browser({}, o), '/settings/browser', 'company'),
  // The company's Google / Microsoft OAuth apps the modules' "Connect with …" use — owner and admins.
  section('sign-in-apps', (o) => m.settings_section_sign_in_apps({}, o), '/settings/sign-in-apps', 'company'),
  // The owner's alone: backups hold the company's recovery code (D11).
  section('backups', (o) => m.settings_section_backups({}, o), '/settings/backups', 'server'),
  // The owner's alone: the server's data on an encrypted volume (plan/phase-server-encryption.md).
  section('encryption', (o) => m.settings_section_encryption({}, o), '/settings/encryption', 'server'),
  // The owner's alone: everything the company owns, in open formats (plan/phase-export.md).
  section('export', (o) => m.settings_section_export({}, o), '/settings/export', 'server'),
]

export function settingsSections(capabilities: Capabilities, options?: { hosted?: boolean }): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => !(options?.hosted && s.id === 'sign-in-apps') && canOpen(capabilities, s.href))
}

/** The current section: exact for the Account root, prefix for the rest. */
export function currentSettingsSection(pathname: string): string | null {
  if (pathname === '/settings') return 'account'
  const hit = SETTINGS_SECTIONS.find(
    (s) => s.href !== '/settings' && (pathname === s.href || pathname.startsWith(`${s.href}/`)),
  )
  return hit?.id ?? null
}

/** The sections someone may open, in sidebar groups (empty groups left out), each in SETTINGS_SECTIONS order. */
export function groupedSettingsSections(
  sections: readonly SettingsSection[],
): { group: SettingsGroup; sections: SettingsSection[] }[] {
  return SETTINGS_GROUPS.map((group) => ({ group, sections: sections.filter((s) => s.group === group) })).filter(
    (g) => g.sections.length > 0,
  )
}
