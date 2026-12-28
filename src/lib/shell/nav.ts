import type { Pathname } from '$app/types'
import { canOpen, type Capabilities } from '$lib/access/capabilities'
import type { EmbedPayload } from '$lib/module-host/embed'
import { m } from '$lib/paraglide/messages.js'
import { moduleHref, PLUGIN_ROUTES } from '$lib/plugins/routes'
/**
 * The app shell's navigation (phase-cohesion rule 1, phase-workspace W-7,
 * polish P-1/P-2): one fixed order — Messages, Calls, Calendar,
 * Website, Email, Projects (the Memory module, wish b3333130), Drive, Company, Settings.
 * AI Co-workers has no entry of its own (wish d432ec2c): it is a Company section
 * ($lib/shell/company-nav), Company is current on its pages. Brand has one (wish 2f3e5c60: it is
 * marketing, not Company), in the Marketing group with Search Console. The assistant is not a nav
 * entry: it is the shell's top bar and panel on every page. The dashboard at
 * `/` is the company badge at the top of the sidebar, not an entry either.
 * Module entries come from the module registry (name + activation state); a
 * module that is not registered is not listed, an inactive one is listed dimmed.
 * Registered modules outside the fixed order follow Memory. An entry whose
 * page the signed-in person may not open (their capability set, e.g. the
 * Website pages for a member) is not listed — the nav never leads to a 403.
 * Pure — shared by the server load and the shell component.
 */
import type { SpeechReadiness } from '$lib/voice/dictation-readiness'
import { companyHome, companyPrefixes, companySections } from './company-nav'
import { moduleName } from './module-name'

export type ShellNavItem = {
  id: string
  name: string
  href: Pathname
  /** false = an inactive module: listed, but dimmed. */
  active: boolean
  /** Path prefixes that belong to this entry besides its href. */
  match?: string[]
}

export type ShellNav = {
  items: ShellNavItem[]
}

/** `internal` modules are the agent's own machinery: never in the owner's nav. */
type ManifestLike = { id: string; name: string; internal?: boolean }

export { moduleHref }

/**
 * The fixed order of the known entries. Each entry's page is its plugin's
 * page in the plugin route map ($lib/plugins/routes) — the same map the
 * plugin gate reads, so a dimmed entry leads to its switched-off page.
 */
const FIXED_ORDER = [
  'messages',
  'calls',
  'calendar',
  'website',
  'email',
  'memory',
  'drive',
] as const

/**
 * Marketing (wish 2f3e5c60): how the company looks and sounds outside (Brand) and how it is found
 * (Search Console). Website stays where it is, it also runs the company's apps; Email's Studio is part
 * of Email. The sidebar shows them as a group once two of them are active (sidebarGroups).
 */
const MARKETING: readonly string[] = ['brand', 'search-console']

/**
 * Plugins with no sidebar entry although they have pages: the daily recap (wish b62eee0d) has no page of
 * its own to show, it is the dashboard's Recap section, its switch is in Settings.
 */
export const NOT_IN_SIDEBAR = ['recap'] as const

/**
 * Entry names that are not the manifest's (en + de messages): Memory is
 * "Projects" — the GTD view of tasks and projects the brain derives from
 * thoughts (wish b3333130); Calls says what it is in German too (8961da08).
 */
const NAMES: Readonly<Record<string, () => string>> = {
  memory: () => m.nav_projects(),
  calls: () => m.nav_calls(),
}

/**
 * Pages that live under one plugin's address but belong to another entry:
 * the questions page stays at /m/memory/questions, but questions left
 * Projects for Messages (wish b3333130).
 */
const EXTRA_MATCH: Readonly<Record<string, readonly string[]>> = {
  messages: ['/m/memory/questions'],
}

/**
 * Plugins whose pages live inside another entry's area (owner, 2026-11-13):
 * no entry of their own; the parent's entry is current on their pages (and
 * on their old addresses, which redirect). GitHub repos is Drive → GitHub,
 * Contacts is Email → Contacts.
 */
export const NESTED_IN: Readonly<Record<string, string>> = { repos: 'drive', contacts: 'email' }

/**
 * Plugins that are part of the shell itself, not a sidebar entry: the
 * Assistant is the top bar and panel on every page (switched off, the shell
 * has neither — ShellData.assistant). Its pages are its own (the plugin
 * route map); Settings → Modules switches it.
 */
export const IN_SHELL = ['assistant'] as const

/** The pages of the plugins nested in `parent` — its match prefixes. */
function nestedMatch(parent: string): string[] {
  return Object.entries(NESTED_IN)
    .filter(([, p]) => p === parent)
    .flatMap(([child]) => [PLUGIN_ROUTES[child]?.page ?? moduleHref(child), moduleHref(child)])
}

/**
 * The Company entry (Contribute 0e10c045): leads to the first Company section
 * this person may open; the other sections they may open are its match prefixes.
 */
function companyItem(capabilities: Capabilities): ShellNavItem[] {
  const href = companyHome(capabilities)
  if (!href) return []
  const match = companyPrefixes(companySections(capabilities)).filter((h) => h !== href)
  return [
    {
      id: 'company',
      name: m.nav_company(),
      href,
      active: true,
      ...(match.length > 0 ? { match } : {}),
    },
  ]
}

export function buildShellNav(
  manifests: readonly ManifestLike[],
  activations: Map<string, boolean>,
  capabilities: Capabilities,
): ShellNav {
  const hidden: readonly string[] = [...IN_SHELL, ...NOT_IN_SIDEBAR]
  const visible = manifests.filter(
    (mf) => mf.internal !== true && !(mf.id in NESTED_IN) && !hidden.includes(mf.id),
  )
  const moduleItem = (mf: ManifestLike): ShellNavItem => {
    const match = [...nestedMatch(mf.id), ...(EXTRA_MATCH[mf.id] ?? [])]
    return {
      id: mf.id,
      name: NAMES[mf.id]?.() ?? moduleName(mf.id, mf.name),
      href: PLUGIN_ROUTES[mf.id]?.page ?? moduleHref(mf.id),
      active: activations.get(mf.id) === true,
      ...(match.length > 0 ? { match } : {}),
    }
  }
  const known = (id: string): ShellNavItem[] => visible.filter((mf) => mf.id === id).map(moduleItem)
  const fixed: readonly string[] = FIXED_ORDER
  const others = visible
    .filter((mf) => !fixed.includes(mf.id) && !MARKETING.includes(mf.id))
    .map(moduleItem)

  const items: ShellNavItem[] = [
    // No AI Co-workers entry (Contribute d432ec2c): it is a Company section, Company is current on /coworkers.
    ...FIXED_ORDER.flatMap(known),
    ...others,
    ...MARKETING.flatMap(known),
    ...companyItem(capabilities),
    { id: 'settings', name: m.nav_settings(), href: '/settings', active: true },
  ]
  return { items: items.filter((item) => canOpen(capabilities, item.href)) }
}

/**
 * The sidebar's groups (owner, 2026-12-20): the active entries in the fixed
 * order, then Marketing (wish 2f3e5c60) under its own heading, then the switched-off modules (the
 * collapsible "Not active" group), and Settings pinned at the foot, outside the scrolling list.
 * One active Marketing entry needs no heading: it stands on its own in the list, before Company.
 */
export function sidebarGroups(items: readonly ShellNavItem[]): {
  active: ShellNavItem[]
  marketing: ShellNavItem[]
  inactive: ShellNavItem[]
  pinned: ShellNavItem[]
} {
  const listed = items.filter((i) => i.id !== 'settings')
  const active = listed.filter((i) => i.active)
  const marketing = active.filter((i) => MARKETING.includes(i.id))
  const grouped = marketing.length > 1
  return {
    active: grouped ? active.filter((i) => !marketing.includes(i)) : active,
    marketing: grouped ? marketing : [],
    inactive: listed.filter((i) => !i.active),
    pinned: items.filter((i) => i.id === 'settings'),
  }
}

/** What the signed-in layout hands the shell. */
export type ShellData = {
  /** Settings → Company, else the founding journey; null until the company has been named. */
  companyName: string | null
  /** The company logo's route (Settings → Company); null = the initial badge. */
  companyLogo: string | null
  /** What this person may open and do — every menu and card decides from this alone. */
  capabilities: Capabilities
  nav: ShellNav
  /**
   * The Assistant plugin is on: the shell shows its top bar field and panel
   * and pages may use it. false = no assistant anywhere in the shell (off
   * means off; a switch takes effect on the next load).
   */
  assistant: boolean
  /** Whether dictation (speech to text: Opper on eigenInference, the own endpoint otherwise) can work, and what is missing. */
  dictation: SpeechReadiness
  /**
   * The top bar's "Make a wish" button: the Make a wish module's embed (contribute.wish-button,
   * plan/phase-module-releases.md §11); null while the module is not loaded (no button).
   */
  wish: EmbedPayload | null
  /** True on a box managed by eigenEnterprise Cloud (EE_FLEET_LOCAL_TOKEN is set); hides self-hosted-only settings like Sign-in apps. */
  hosted?: boolean
}

/**
 * Whether a page renders inside the shell. The welcome tour and the first-run
 * provider gate are full-screen flows of their own, and so is a call's own tab
 * (no nav to wander off to mid-call); signed-out pages carry no shell data at all.
 */
export function shellVisible(data: {
  shell?: ShellData | null
  showWelcome?: boolean
  needsOnboarding?: boolean
  callTab?: boolean
}): boolean {
  if (!data.shell) return false
  return data.showWelcome !== true && data.needsOnboarding !== true && data.callTab !== true
}

/** Route match: exact for "/", segment prefix for everything else. */
export function navItemCurrent(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * The one entry that is current for a path: the longest matching href or
 * match prefix wins (so a module's match prefix beats a shorter href).
 */
export function currentNavId(items: readonly ShellNavItem[], pathname: string): string | null {
  let best: { id: string; len: number } | null = null
  for (const item of items) {
    for (const prefix of [item.href, ...(item.match ?? [])]) {
      if (navItemCurrent(prefix, pathname) && (!best || prefix.length > best.len)) {
        best = { id: item.id, len: prefix.length }
      }
    }
  }
  return best?.id ?? null
}
