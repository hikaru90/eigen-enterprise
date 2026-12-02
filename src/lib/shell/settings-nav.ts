/**
 * The one settings sub-navigation (phase-cohesion rule 3): only what belongs
 * to the whole company. Module settings live on their module's page. Which
 * sections someone sees comes from their capability set (the same rules the
 * section pages guard with), so no tab leads to a 403.
 */

import type { Pathname } from '$app/types'
import { canOpen, type Capabilities } from '$lib/access/capabilities'

export type SettingsSection = {
  id: string
  name: string
  href: Pathname
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: 'account', name: 'Account', href: '/settings' },
  // Company, Members & invites, Org chart and Co-workers are the Company entry's
  // tabs now (Contribute 0e10c045) — same pages, same addresses: $lib/shell/company-nav.
  // The company's domains: bought through eigenEnterprise or connected (plan/managed-domains.md) — owner and admins.
  { id: 'domains', name: 'Domains', href: '/settings/domains' },
  { id: 'llm', name: 'AI provider', href: '/settings/llm' },
  // Where the AI money goes: the company's for owner and admins, a member's own for a member (f869112e).
  { id: 'ai-usage', name: 'AI usage', href: '/settings/ai-usage' },
  { id: 'passkeys', name: 'Passkeys & sessions', href: '/settings/passkeys' },
  { id: 'api-keys', name: 'API keys', href: '/settings/api-keys' },
  // Links out to pages with no sidebar entry (wish b3333130, 95027aca): the company brain's
  // settings (also behind the Ask bar's brain icon) and Brand (no sidebar entry any more).
  { id: 'company-brain', name: 'Company brain', href: '/m/memory/settings' },
  { id: 'brand', name: 'Brand', href: '/brand' },
  // No Approval-mode section (owner, 2026-11-27, Contribute a8494cc2): the one
  // approval-mode control lives under the chat composer — a second settings page
  // for the same dropdown was removed, not moved.
  // Every plugin, on or off, and the switch (owner, 2026-11-12) — owner and admins.
  { id: 'modules', name: 'Plugins', href: '/settings/modules' },
  // Updating eigenEnterprise on this server (ee does it) — owner and admins.
  { id: 'updates', name: 'Updates', href: '/settings/updates' },
  // The owner's alone: backups hold the company's recovery code (D11).
  { id: 'backups', name: 'Backups', href: '/settings/backups' },
  // The owner's alone: everything the company owns, in open formats (plan/phase-export.md).
  { id: 'export', name: 'Export', href: '/settings/export' },
]

export function settingsSections(capabilities: Capabilities): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => canOpen(capabilities, s.href))
}

/** The current section: exact for the Account root, prefix for the rest. */
export function currentSettingsSection(pathname: string): string | null {
  if (pathname === '/settings') return 'account'
  const hit = SETTINGS_SECTIONS.find(
    (s) => s.href !== '/settings' && (pathname === s.href || pathname.startsWith(`${s.href}/`)),
  )
  return hit?.id ?? null
}
