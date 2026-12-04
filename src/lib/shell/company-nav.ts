/**
 * The Company area (Contribute 0e10c045, 2026-12-01): Settings had grown too
 * much, so who the company is and who works in it — its name and logo, members
 * and invites, the org chart, its AI co-workers, its brand and its brain — is its own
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
  /** Further path prefixes that belong to this section (its pages that are not below `href`). */
  match?: readonly Pathname[]
}

/** A section whose name is read in the current locale each time (Paraglide), not frozen at import. */
const section = (
  id: string,
  name: () => string,
  href: Pathname,
  match?: readonly Pathname[],
): CompanySection => ({
  id,
  get name() {
    return name()
  },
  href,
  ...(match ? { match } : {}),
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
  // The company brain is a Company tab, "Firmengehirn" in German (owner, 2026-12-04): it used to sit
  // under Projects' frame, so the Ask bar's brain icon seemed to land on Projects. Its pages keep their
  // addresses (/m/memory/capture and below, /m/memory/overview, /m/memory/settings) — nothing to redirect.
  section('brain', () => m.brain_title(), '/m/memory/capture', [
    '/m/memory/overview',
    '/m/memory/settings',
  ]),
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
  const under = (p: string) => pathname === p || pathname.startsWith(`${p}/`)
  const hit = COMPANY_SECTIONS.find((s) => [s.href, ...(s.match ?? [])].some(under))
  return hit?.id ?? null
}

/** Every path prefix of these sections (the sidebar's Company entry is current on all of them). */
export function companyPrefixes(sections: readonly CompanySection[]): Pathname[] {
  return sections.flatMap((s) => [s.href, ...(s.match ?? [])])
}
