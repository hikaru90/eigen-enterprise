/**
 * The one settings sub-navigation (phase-cohesion rule 3): only what belongs
 * to the whole company. Module settings live on their module's page. Which
 * sections someone sees comes from their capability set (the same rules the
 * section pages guard with), so no tab leads to a 403.
 */

import type { Pathname } from '$app/types'
import { canOpen, type Capabilities } from '$lib/access/capabilities'
import { m } from '$lib/paraglide/messages.js'

export type SettingsSection = {
  id: string
  name: string
  href: Pathname
}

/** A section whose name is read in the current locale each time (Paraglide), not frozen at import. */
const section = (id: string, name: () => string, href: Pathname): SettingsSection => ({
  id,
  get name() {
    return name()
  },
  href,
})

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  section('account', () => m.settings_section_account(), '/settings'),
  // Company, Members & invites, Org chart and Co-workers are the Company entry's
  // tabs now (Contribute 0e10c045) — same pages, same addresses: $lib/shell/company-nav.
  // The company's domains: bought through eigenEnterprise or connected (plan/managed-domains.md) — owner and admins.
  section('domains', () => m.settings_section_domains(), '/settings/domains'),
  section('llm', () => m.settings_section_llm(), '/settings/llm'),
  // Where the AI money goes: the company's for owner and admins, a member's own for a member (f869112e).
  section('ai-usage', () => m.settings_section_ai_usage(), '/settings/ai-usage'),
  section('passkeys', () => m.settings_section_passkeys(), '/settings/passkeys'),
  section('api-keys', () => m.settings_section_api_keys(), '/settings/api-keys'),
  // No Company brain link (Contribute 86953958, 2026-12-03): the Ask bar's brain icon is the way
  // to the company brain; /m/memory/settings itself is unchanged. No Brand link either
  // (Contribute 8a2ddc1d): Brand is a Company section ($lib/shell/company-nav).
  // No Approval-mode section (owner, 2026-11-27, Contribute a8494cc2): the one
  // approval-mode control lives under the chat composer — a second settings page
  // for the same dropdown was removed, not moved.
  // Every plugin, on or off, and the switch (owner, 2026-11-12) — owner and admins.
  section('modules', () => m.settings_section_plugins(), '/settings/modules'),
  // Read-only checks of this company's own server — owner and admins.
  section('security', () => m.settings_section_security(), '/settings/security'),
  // Updating eigenEnterprise on this server (ee does it) — owner and admins.
  section('updates', () => m.settings_section_updates(), '/settings/updates'),
  // Where Drive keeps its files: this server's disk or an S3 bucket (plan/phase-drive-storage.md) — owner and admins.
  section('drive-storage', () => m.settings_section_drive_storage(), '/settings/drive-storage'),
  // The company's Google / Microsoft OAuth apps the modules' "Connect with …" use — owner and admins.
  section('sign-in-apps', () => m.settings_section_sign_in_apps(), '/settings/sign-in-apps'),
  // The owner's alone: backups hold the company's recovery code (D11).
  section('backups', () => m.settings_section_backups(), '/settings/backups'),
  // The owner's alone: the server's data on an encrypted volume (plan/phase-server-encryption.md).
  section('encryption', () => m.settings_section_encryption(), '/settings/encryption'),
  // The owner's alone: everything the company owns, in open formats (plan/phase-export.md).
  section('export', () => m.settings_section_export(), '/settings/export'),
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
