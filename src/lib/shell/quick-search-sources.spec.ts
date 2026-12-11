import { describe, expect, it } from 'vitest'
import { capabilitiesFor } from '$lib/server/auth/capabilities'
import { buildQuickSearchEntries, COMPANY_BRAIN_HREF } from './quick-search-sources'

const manifests = [
  { id: 'messages', name: 'Messages' },
  { id: 'calendar', name: 'Calendar' },
  { id: 'website', name: 'Website' },
  { id: 'contacts', name: 'Contacts' },
  { id: 'assistant', name: 'Assistant' },
  { id: 'kernel', name: 'Kernel', internal: true },
]
const activations = new Map([
  ['messages', true],
  ['calendar', false],
  ['website', true],
  ['contacts', true],
  ['assistant', true],
  ['kernel', true],
])

function build(role: 'owner' | 'member', locale: 'en' | 'de' = 'en') {
  return buildQuickSearchEntries({
    locale,
    manifests,
    activations,
    capabilities: capabilitiesFor(role),
    org: [
      { id: 'u1', name: 'Anna', kind: 'human', role: 'admin', title: 'Sales' },
      { id: 'u2', name: 'Robo', kind: 'coworker', role: 'member', title: null },
    ],
    contacts: [{ id: 'c1', name: 'Jo', organisation: 'Acme', title: null }],
  })
}

describe('buildQuickSearchEntries', () => {
  it('lists active, non-internal modules the person may open; not inactive ones', () => {
    const modules = build('owner')
      .filter((e) => e.kind === 'module')
      .map((e) => e.title)
    expect(modules).toEqual(expect.arrayContaining(['Messages', 'Website', 'Contacts']))
    expect(modules).not.toContain('Calendar')
    expect(modules).not.toContain('Kernel')
  })

  it('features are the nav pages, settings and company sections the person may open', () => {
    const owner = build('owner')
      .filter((e) => e.kind === 'feature')
      .map((e) => e.href)
    expect(owner).toEqual(
      expect.arrayContaining([
        '/coworkers',
        '/settings',
        '/settings/ai-usage',
        '/settings/org',
        '/settings/export',
      ]),
    )
    const member = build('member')
      .filter((e) => e.kind === 'feature')
      .map((e) => e.href)
    expect(member).not.toContain('/settings/export')
    expect(member).toContain('/settings/org')
  })

  it('a member does not find the pages they may not open (no 403 from search)', () => {
    const member = build('member').map((e) => e.href)
    expect(member).not.toContain('/m/website')
  })

  it('people: members and co-workers to their profile, contacts to their card', () => {
    const people = build('member').filter((e) => e.kind === 'person')
    expect(people).toEqual([
      {
        kind: 'person',
        id: 'person:u1',
        title: 'Anna',
        subtitle: 'Admin · Sales',
        href: '/settings/org/u1',
      },
      {
        kind: 'person',
        id: 'person:u2',
        title: 'Robo',
        subtitle: 'AI co-worker',
        href: '/settings/org/u2',
      },
      {
        kind: 'person',
        id: 'contact:c1',
        title: 'Jo',
        subtitle: 'Contact · Acme',
        href: '/m/email/people/c1',
      },
    ])
  })

  it('ends with the company brain', () => {
    const all = build('member')
    expect(all.at(-1)).toEqual({
      kind: 'brain',
      id: 'brain',
      title: 'Company brain',
      subtitle: null,
      href: COMPANY_BRAIN_HREF,
    })
  })

  it('a de reader finds modules under their German name, with the English name kept as an alias', () => {
    const de = buildQuickSearchEntries({
      locale: 'de',
      manifests: [{ id: 'drive', name: 'Drive' }],
      activations: new Map([['drive', true]]),
      capabilities: capabilitiesFor('owner'),
      org: [],
      contacts: [],
    }).find((x) => x.kind === 'module')
    expect(de?.title).toBe('Ablage')
    expect(de?.aliases).toEqual(['Drive'])
  })

  it('an en reader sees the English module name, with the German one as an alias', () => {
    const en = build('owner', 'en').find((x) => x.kind === 'module' && x.href.includes('calendar'))
    const all = build('owner', 'de').filter((x) => x.kind === 'module').map((x) => x.title)
    expect(all).toEqual(expect.arrayContaining(['Nachrichten', 'Webseite', 'Kontakte']))
    expect(build('owner', 'en').find((x) => x.title === 'Messages')?.aliases).toEqual(['Nachrichten'])
    expect(en).toBeUndefined()
  })

  it('a de reader sees pages, Settings and Company sections and the brain in German too', () => {
    const de = build('owner', 'de')
    expect(de.find((x) => x.href === '/settings' && x.subtitle === null)?.title).toBe('Einstellungen')
    expect(de.filter((x) => x.kind === 'feature' && x.href.startsWith('/settings/') && x.href !== '/settings/company' && x.href !== '/settings/members' && x.href !== '/settings/org').every((x) => x.subtitle === 'Einstellungen')).toBe(true)
    expect(de.find((x) => x.href === '/settings/org')?.subtitle).toBe('Firma')
    expect(de.find((x) => x.kind === 'brain')?.title).toBe('Firmengehirn')
  })
})

