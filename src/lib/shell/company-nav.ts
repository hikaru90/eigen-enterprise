/**
 * The Company area (Contribute 0e10c045, 2026-12-01): Settings had grown too
 * much, so who the company is and who works in it — its name and logo, members
 * and invites, the org chart, its AI co-workers and its brand — is its own
 * sidebar entry with its own tabs. The pages keep their addresses (nothing
 * moved, nothing to redirect); only the navigation that leads to them changed. Which sections
 * someone sees comes from their capability set, so no tab leads to a 403.
 */

import type { Pathname } from '$app/types'
import { canOpen, type Capabilities } from '$lib/access/capabilities'
import { m } from '$lib/paraglide/messages.js'

export type CompanySection = {
  id: string
  name: string
  href: Pathname
}

/** A section whose name is read in the current locale each time (Paraglide), not frozen at import. */
const section = (id: string, name: () => string, href: Pathname): CompanySection => ({
  id,
  get name() {
    return name()
  },
  href,
})

export const COMPANY_SECTIONS: readonly CompanySection[] = [
  // The company's name and logo (top left of the app) — owner and admins.
  section('company', () => m.nav_company_profile(), '/settings/company'),
  section('members', () => m.nav_company_members(), '/settings/members'),
  // Who reports to whom, people and AI co-workers (plan/phase-ai-coworkers.md C5) — every member;
  // a seat's profile is below it (/settings/org/[id]).
  section('org', () => m.nav_company_org(), '/settings/org'),
  // AI Co-workers is a Company section, not a sidebar entry of its own (Contribute d432ec2c,
  // 2026-12-03): its page keeps its address (/coworkers) and wears the Company header;
  // /settings/coworkers still redirects there.
  section('coworkers', () => m.nav_company_coworkers(), '/coworkers'),
  // Brand is company identity (Contribute 8a2ddc1d, 2026-12-03): out of Settings, into Company;
  // its pages keep their address (/brand and below).
  section('brand', () => m.nav_company_brand(), '/brand'),
]

export function companySections(capabilities: Capabilities): CompanySection[] {
  return COMPANY_SECTIONS.filter((s) => canOpen(capabilities, s.href))
}

/** Where the sidebar's Company entry leads: the first section this person may open, or null (no entry). */
export function companyHome(capabilities: Capabilities): Pathname | null {
  return companySections(capabilities)[0]?.href ?? null
}

/** The current Company section for a path (segment prefix), or null outside the area. */
export function currentCompanySection(pathname: string): string | null {
  const hit = COMPANY_SECTIONS.find((s) => pathname === s.href || pathname.startsWith(`${s.href}/`))
  return hit?.id ?? null
}
