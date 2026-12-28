import { moduleName } from './module-name'
import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '$lib/paraglide/runtime'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import { buildShellNav, currentNavId, IN_SHELL, navItemCurrent, shellVisible, sidebarGroups } from './nav'

const manifest = (id: string, name: string) => ({ id, name, description: `${name} does work.` })
const owner = Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Capabilities
const member = Object.fromEntries(CAPABILITIES.map((c) => [c, false])) as Capabilities

describe('buildShellNav', () => {
  it("never lists internal modules (the agent's own machinery)", () => {
    const nav = buildShellNav(
      [
        manifest('website', 'Website'),
        { ...manifest('orchestrator', 'Agent internals'), internal: true },
      ],
      new Map([
        ['website', true],
        ['orchestrator', true],
      ]),
      owner,
    )
    expect(nav.items.map((i) => i.id)).toEqual(['website', 'company', 'settings'])
  })

  it('keeps the one fixed order: Messages, Calls, Calendar, Website, Email, Projects, Drive, Brand, Company, Settings', () => {
    const nav = buildShellNav(
      [
        manifest('drive', 'Drive'),
        manifest('memory', 'Memory'),
        manifest('chat-gateway', 'Chat gateway'),
        manifest('website', 'Website'),
        manifest('brand', 'Brand'),
        manifest('email', 'Email'),
        manifest('messages', 'Messages'),
        manifest('calls', 'Calls'),
        manifest('calendar', 'Calendar'),
      ],
      new Map([
        ['messages', true],
        ['calls', true],
        ['calendar', true],
        ['website', true],
        ['email', true],
        ['brand', false],
        ['drive', true],
      ]),
      owner,
    )
    expect(nav.items.map((i) => [i.name, i.href, i.active])).toEqual([
      ['Messages', '/messages', true],
      ['Calls', '/calls', true],
      ['Calendar', '/m/calendar', true],
      ['Website', '/m/website', true],
      ['Email', '/m/email', true],
      ['Projects', '/m/memory', false],
      ['Drive', '/drive', true],
      ['Chat gateway', '/m/chat-gateway', false],
      ['Brand', '/brand', false],
      ['Company', '/settings/company', true],
      ['Settings', '/settings', true],
    ])
  })

  it('has no entry for the Assistant: it is the top bar and panel of the shell itself (on or off)', () => {
    expect(IN_SHELL).toEqual(['assistant'])
    for (const on of [true, false]) {
      const nav = buildShellNav(
        [manifest('assistant', 'Assistant'), manifest('messages', 'Messages')],
        new Map([
          ['assistant', on],
          ['messages', true],
        ]),
        owner,
      )
      expect(nav.items.map((i) => i.id)).toEqual(['messages', 'company', 'settings'])
    }
  })

  it('always carries Company and Settings, even with no modules; AI Co-workers is inside Company (d432ec2c)', () => {
    const nav = buildShellNav([], new Map(), member)
    expect(nav.items.map((i) => i.href)).toEqual(['/settings/org', '/settings'])
    expect(nav.items.map((i) => i.id)).not.toContain('coworkers')
  })

  it('never lists a page the person cannot open: no Website for a member, modules it does not know stay', () => {
    const manifests = [
      manifest('messages', 'Messages'),
      manifest('website', 'Website'),
      manifest('chat-gateway', 'Chat gateway'),
    ]
    const active = new Map([
      ['messages', true],
      ['website', true],
      ['chat-gateway', true],
    ])
    expect(buildShellNav(manifests, active, member).items.map((i) => i.id)).toEqual([
      'messages',
      'chat-gateway',
      'company',
      'settings',
    ])
    expect(buildShellNav(manifests, active, owner).items.map((i) => i.id)).toEqual([
      'messages',
      'website',
      'chat-gateway',
      'company',
      'settings',
    ])
  })

  it('lists GitHub repos and Contacts inside Drive and Email, not as entries of their own (owner, 2026-11-13)', () => {
    const nav = buildShellNav(
      [
        manifest('email', 'Email'),
        manifest('drive', 'Drive'),
        manifest('repos', 'GitHub repos'),
        manifest('contacts', 'Contacts'),
      ],
      new Map([
        ['email', true],
        ['drive', true],
        ['repos', true],
        ['contacts', true],
      ]),
      owner,
    )
    expect(nav.items.map((i) => i.id)).toEqual(['email', 'drive', 'company', 'settings'])
    expect(nav.items.find((i) => i.id === 'drive')?.match).toEqual(['/drive/github', '/m/repos'])
    expect(nav.items.find((i) => i.id === 'email')?.match).toEqual([
      '/m/email/people',
      '/m/contacts',
    ])
    for (const [path, id] of [
      ['/drive/github', 'drive'],
      ['/m/repos', 'drive'],
      ['/m/email/people/abc', 'email'],
      ['/m/contacts/new', 'email'],
    ] as const) {
      expect(currentNavId(nav.items, path)).toBe(id)
    }
  })

  it('highlights Company on its sections (Contribute 0e10c045), AI Co-workers included (d432ec2c)', () => {
    const nav = buildShellNav([], new Map(), owner)
    expect(nav.items.find((i) => i.id === 'coworkers')).toBeUndefined()
    const company = nav.items.find((i) => i.id === 'company')
    expect(company?.href).toBe('/settings/company')
    expect(company?.match).toEqual([
      '/settings/members',
      '/settings/org',
      '/coworkers',
      '/m/memory/capture',
      '/m/memory/overview',
      '/m/memory/settings',
    ])
    for (const [path, id] of [
      ['/coworkers', 'company'],
      ['/coworkers/x', 'company'],
      ['/settings/company', 'company'],
      ['/settings/members', 'company'],
      ['/settings/org', 'company'],
      ['/settings/org/cw1', 'company'],
      ['/settings', 'settings'],
      ['/settings/extensions', 'settings'],
    ] as const) {
      expect(currentNavId(nav.items, path)).toBe(id)
    }
  })

  it('names Memory "Projects" and keeps Calls as its own entry (wishes b3333130, 8961da08)', () => {
    const nav = buildShellNav(
      [manifest('memory', 'Memory'), manifest('calls', 'Calls')],
      new Map([
        ['memory', true],
        ['calls', true],
      ]),
      owner,
    )
    expect(
      nav.items
        .filter((i) => i.id === 'memory' || i.id === 'calls')
        .map((i) => [i.id, i.name, i.href]),
    ).toEqual([
      ['calls', 'Calls', '/calls'],
      ['memory', 'Projects', '/m/memory'],
    ])
  })

  it('has a Brand entry of its own, current on its pages; Recap has none (wishes 2f3e5c60, b62eee0d)', () => {
    const withRecap = buildShellNav([manifest('recap', 'Recap')], new Map([['recap', true]]), owner)
    // The daily recap is the dashboard's Recap section (wish b62eee0d): no sidebar entry.
    expect(withRecap.items.map((i) => i.id)).not.toContain('recap')
    const nav = buildShellNav([manifest('brand', 'Brand')], new Map([['brand', true]]), owner)
    expect(nav.items.map((i) => i.id)).toEqual(['brand', 'company', 'settings'])
    expect(currentNavId(nav.items, '/brand')).toBe('brand')
    expect(currentNavId(nav.items, '/brand/material')).toBe('brand')
    expect(nav.items.find((i) => i.id === 'settings')?.match).toBeUndefined()
  })

  it('makes Messages current on the questions page: questions left Projects (wish b3333130)', () => {
    const nav = buildShellNav(
      [manifest('messages', 'Messages'), manifest('memory', 'Memory')],
      new Map([
        ['messages', true],
        ['memory', true],
      ]),
      owner,
    )
    expect(currentNavId(nav.items, '/m/memory/questions')).toBe('messages')
    expect(currentNavId(nav.items, '/m/memory/tasks')).toBe('memory')
  })

  it('makes Company current on the company brain, not Projects: it is a Company tab (owner, 2026-12-04)', () => {
    const nav = buildShellNav([manifest('memory', 'Memory')], new Map([['memory', true]]), owner)
    for (const path of [
      '/m/memory/capture',
      '/m/memory/capture/intake',
      '/m/memory/overview',
      '/m/memory/settings',
    ]) {
      expect(currentNavId(nav.items, path)).toBe('company')
    }
    expect(currentNavId(nav.items, '/m/memory/projects')).toBe('memory')
  })

  it('has no Assistant, Overview or Agent entry: the assistant is the top bar, the dashboard is the company badge (P-1, P-2)', () => {
    const nav = buildShellNav([manifest('website', 'Website')], new Map([['website', true]]), owner)
    expect(nav.items.map((i) => i.id)).not.toContain('chat')
    expect(nav.items.map((i) => i.id)).not.toContain('overview')
    expect(nav.items.map((i) => i.id)).not.toContain('agent')
    expect(nav.items.map((i) => i.href)).not.toContain('/')
  })
})

describe('currentNavId', () => {
  const nav = buildShellNav(
    [manifest('website', 'Website'), manifest('brand', 'Brand'), manifest('memory', 'Memory')],
    new Map(),
    owner,
  )
  it.each([
    ['/', null],
    ['/overview', null],
    ['/m/website/settings', 'website'],
    ['/brand/editor/x', 'brand'],
    ['/assistant', null],
    ['/assistant/12', null],
    ['/agent/runs/12', null],
    ['/runs', null],
    ['/activity', null],
    ['/settings/extensions', 'settings'],
    ['/m/memory/notes', 'memory'],
    // The company brain is a Company tab (owner, 2026-12-04), not Projects.
    ['/m/memory/capture', 'company'],
    ['/memory/tasks', null],
    ['/capture', null],
    ['/settings/api-keys', 'settings'],
    ['/nowhere', null],
  ])('%s -> %s', (path, id) => {
    expect(currentNavId(nav.items, path)).toBe(id)
  })
})

describe('shellVisible', () => {
  const shell = {
    companyName: null,
    companyLogo: null,
    capabilities: member,
    nav: buildShellNav([], new Map(), member),
    dictation: { ready: true } as const,
  }
  it('shows the shell for ordinary signed-in pages', () => {
    expect(shellVisible({ shell })).toBe(true)
  })
  it('hides the shell during the welcome tour and the first-run provider gate', () => {
    expect(shellVisible({ shell, showWelcome: true, needsOnboarding: false })).toBe(false)
    expect(shellVisible({ shell, showWelcome: false, needsOnboarding: true })).toBe(false)
  })
  it("hides the shell in a call's own tab", () => {
    expect(shellVisible({ shell, callTab: true })).toBe(false)
    expect(shellVisible({ shell, callTab: false })).toBe(true)
  })
  it('hides the shell when there is no signed-in shell data', () => {
    expect(shellVisible({ shell: null })).toBe(false)
  })
})

describe('navItemCurrent', () => {
  it('matches chat exactly and other entries by prefix', () => {
    expect(navItemCurrent('/', '/')).toBe(true)
    expect(navItemCurrent('/', '/overview')).toBe(false)
    expect(navItemCurrent('/m/website', '/m/website')).toBe(true)
    expect(navItemCurrent('/settings', '/settings/llm')).toBe(true)
    expect(navItemCurrent('/m/web', '/m/website')).toBe(false)
  })
})

describe('the German nav (wish d43077fa: no Denglisch)', () => {
  afterEach(() => setLocale('en', { reload: false }))

  const all = [
    manifest('messages', 'Messages'),
    manifest('calls', 'Calls'),
    manifest('calendar', 'Calendar'),
    manifest('website', 'Website'),
    manifest('email', 'Email'),
    manifest('memory', 'Memory'),
    manifest('drive', 'Drive'),
    manifest('recap', 'Recap'),
    manifest('contacts', 'Contacts'),
    manifest('coworkers', 'Co-workers'),
    manifest('contribute', 'Make a wish'),
    manifest('traces', 'Traces'),
  ]
  const on = new Map(all.map((mf) => [mf.id, true]))

  it('names every entry in German: Nachrichten, Kalender, Ablage, Webseite, Zusammenfassung', () => {
    setLocale('de', { reload: false })
    const names = Object.fromEntries(buildShellNav(all, on, owner).items.map((i) => [i.id, i.name]))
    expect(names).toMatchObject({
      messages: 'Nachrichten',
      calls: 'Anrufe',
      calendar: 'Kalender',
      website: 'Webseite',
      email: 'E-Mail',
      memory: 'Projekte',
      drive: 'Ablage',
      settings: 'Einstellungen',
    })
    // Recap is off the sidebar (wish b62eee0d, on the dashboard now); its German name stays.
    expect(moduleName('recap', 'Recap')).toBe('Zusammenfassung')
  })

  it('shows no untranslated English module name', () => {
    const english = buildShellNav(all, on, owner).items
    setLocale('de', { reload: false })
    const german = buildShellNav(all, on, owner).items
    const manifestNames = new Set(all.map((mf) => mf.name))
    for (const [i, item] of german.entries()) {
      expect(item.name, item.id).not.toBe(english[i].name)
      expect(manifestNames.has(item.name), item.id).toBe(false)
    }
  })
})

describe('sidebarGroups (owner, 2026-12-20)', () => {
  it('lists the active entries in order, then the switched-off ones, and pins Settings', () => {
    const nav = buildShellNav(
      [manifest('drive', 'Drive'), manifest('messages', 'Messages'), manifest('email', 'Email')],
      new Map([
        ['messages', true],
        ['email', false],
        ['drive', true],
      ]),
      owner,
    )
    const groups = sidebarGroups(nav.items)
    expect(groups.active.map((i) => i.id)).toEqual(['messages', 'drive', 'company'])
    expect(groups.inactive.map((i) => i.id)).toEqual(['email'])
    expect(groups.pinned.map((i) => i.id)).toEqual(['settings'])
  })

  it('groups Brand and Search Console under Marketing; one of them alone stands on its own (wish 2f3e5c60)', () => {
    const manifests = [
      manifest('search-console', 'Search Console'),
      manifest('brand', 'Brand'),
      manifest('website', 'Website'),
      manifest('crm', 'CRM'),
    ]
    const groupsWith = (on: readonly string[]) => {
      const groups = sidebarGroups(buildShellNav(manifests, new Map(on.map((id) => [id, true])), owner).items)
      return [groups.active, groups.marketing, groups.inactive].map((g) => g.map((i) => i.id))
    }
    expect(groupsWith(['website', 'crm', 'brand', 'search-console'])).toEqual([
      ['website', 'crm', 'company'],
      ['brand', 'search-console'],
      [],
    ])
    expect(groupsWith(['website', 'crm', 'brand'])).toEqual([
      ['website', 'crm', 'brand', 'company'],
      [],
      ['search-console'],
    ])
  })
})
