import { canOpen, type Capabilities } from '$lib/access/capabilities'
import type { QuickSearchEntry } from '$lib/kernel/search-tools'
import { moduleHref, PLUGIN_ROUTES } from '$lib/plugins/routes'
import { m } from '$lib/paraglide/messages.js'
import { locales, type Locale } from '$lib/paraglide/runtime'
import { COMPANY_SECTIONS } from './company-nav'
import { moduleName } from './module-name'
import { buildShellNav } from './nav'
import { SETTINGS_SECTIONS } from './settings-nav'

/**
 * What quick search (search.quick, the ⌘K spotlight; wish b932e322) may find for one
 * person, from structured sources only: the shell's own nav and the Settings and Company
 * sections (features), the module registry (active modules), the org chart and the contacts
 * they may see (people), and the company brain. Every page is filtered by the same
 * capability rule the nav uses, so search never leads to a 403. Pure.
 */

/** The company brain's page. TODO(wishes 2026-12-03 stream M): move to the brain page once it exists. */
export const COMPANY_BRAIN_HREF = '/m/memory/capture'

type ManifestLike = { id: string; name: string; internal?: boolean }
export type OrgSeat = {
  id: string
  name: string
  kind: 'human' | 'coworker'
  role: 'owner' | 'admin' | 'member'
  title: string | null
}
export type ContactSeat = {
  id: string
  name: string
  organisation: string | null
  title: string | null
}

const ROLE_LABEL: Record<OrgSeat['role'], (o: { locale: Locale }) => string> = {
  owner: (o) => m.settings_members_role_owner({}, o),
  admin: (o) => m.settings_members_role_admin({}, o),
  member: (o) => m.settings_members_role_member({}, o),
}

export function buildQuickSearchEntries(input: {
  /** The caller's UI language: module titles are shown in it, the other languages' names match too. */
  locale: Locale
  manifests: readonly ManifestLike[]
  activations: Map<string, boolean>
  capabilities: Capabilities
  org: readonly OrgSeat[]
  contacts: readonly ContactSeat[]
}): QuickSearchEntry[] {
  const { capabilities } = input
  const seen = new Set<string>()
  const page = (
    kind: 'feature' | 'module',
    title: string,
    href: string,
    subtitle: string | null,
  ): QuickSearchEntry[] => {
    const id = `${kind}:${href}#${title}`
    if (!canOpen(capabilities, href) || seen.has(id)) return []
    seen.add(id)
    return [{ kind, id, title, subtitle, href }]
  }

  const modules = input.manifests
    .filter((m) => m.internal !== true && input.activations.get(m.id) === true)
    .flatMap((m) => {
      const title = moduleName(m.id, m.name, input.locale)
      const aliases = [...new Set(locales.map((l) => moduleName(m.id, m.name, l)))].filter(
        (n) => n !== title,
      )
      return page('module', title, PLUGIN_ROUTES[m.id]?.page ?? moduleHref(m.id), null).map(
        (entry) => ({ ...entry, aliases }),
      )
    })
  const moduleIds = new Set(input.manifests.map((m) => m.id))

  // Feature titles in the caller's UI language, like module titles (the nav catalogs' own messages).
  const inLocale = { locale: input.locale }
  const companyLabel = m.nav_company({}, inLocale)
  const settingsLabel = m.nav_settings({}, inLocale)
  const shellItems = buildShellNav(input.manifests, input.activations, capabilities).items.filter(
    (item) => !moduleIds.has(item.id) && item.id !== 'company',
  )
  const features = [
    // The sidebar's own entries that are not modules or Company: today only Settings (named in the
    // caller's language); any later entry keeps its own nav name rather than breaking the whole search.
    ...shellItems.flatMap((item) =>
      page('feature', item.id === 'settings' ? settingsLabel : item.name, item.href, null),
    ),
    ...COMPANY_SECTIONS.flatMap((s) => page('feature', s.nameIn(input.locale), s.href, companyLabel)),
    ...SETTINGS_SECTIONS.flatMap((s) => page('feature', s.nameIn(input.locale), s.href, settingsLabel)),
  ]

  const people: QuickSearchEntry[] = [
    ...input.org.map((p) => ({
      kind: 'person' as const,
      id: `person:${p.id}`,
      title: p.name,
      subtitle:
        p.kind === 'coworker'
          ? m.settings_aiusage_ai_coworker({}, { locale: input.locale })
          : [ROLE_LABEL[p.role]({ locale: input.locale }), p.title].filter(Boolean).join(' · '),
      href: `/settings/org/${p.id}`,
    })),
    ...input.contacts.map((c) => ({
      kind: 'person' as const,
      id: `contact:${c.id}`,
      title: c.name,
      subtitle: [m.email_inbox_recipient_contact({}, { locale: input.locale }), c.organisation ?? c.title]
        .filter(Boolean)
        .join(' · '),
      href: `/m/email/people/${c.id}`,
    })),
  ]

  const brain: QuickSearchEntry = {
    kind: 'brain',
    id: 'brain',
    title: m.brain_title({}, inLocale),
    subtitle: null,
    href: COMPANY_BRAIN_HREF,
  }
  return [...features, ...modules, ...people, brain]
}
