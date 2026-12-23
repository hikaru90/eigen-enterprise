import { describe, expect, it } from 'vitest'
import { currentAreaTab } from '$lib/shell/area-nav'
import {
  EMAIL_MARKETING_TABS,
  EMAIL_SETTINGS_TABS,
  EMAIL_SETUP_TABS,
  EMAIL_TABS,
  emailLanding,
  emailMarketingTabs,
  emailModeOfTab,
  emailModeTabs,
  emailStudioGroups,
  emailTabs,
} from './tabs'

describe('Mailbox, Email Studio and Email settings (owner 2026-12-23)', () => {
  it('the mailbox is only the inbox; Studio is what the company sends and Contacts; settings apply to both', () => {
    expect(emailModeTabs({ isAdmin: true }, 'mailbox').map((t) => t.id)).toEqual(['inbox'])
    expect(emailModeTabs({ isAdmin: true }, 'studio').map((t) => t.id)).toEqual([
      'marketing',
      'transactional',
      'people',
      'setup',
    ])
    expect(emailModeTabs({ isAdmin: false }, 'studio').map((t) => t.id)).toEqual(['marketing', 'people', 'setup'])
    expect(emailModeTabs({ isAdmin: false }, 'settings')).toEqual(EMAIL_SETTINGS_TABS)
  })
  it('the Studio sidebar holds every Studio section once, under an id of its own', () => {
    const ids = (isAdmin: boolean) => emailStudioGroups({ isAdmin }).flatMap((g) => g.tabs.map((t) => t.id))
    expect(ids(true)).toEqual([
      ...EMAIL_MARKETING_TABS.map((t) => t.id),
      'transactional',
      'people',
      ...EMAIL_SETUP_TABS.map((t) => t.id),
    ])
    expect(new Set(ids(true)).size).toBe(ids(true).length)
    for (const id of ['sent', 'overview', 'transactional']) expect(ids(false)).not.toContain(id)
  })
  it('every tab belongs to exactly one mode — nothing disappeared', () => {
    for (const t of EMAIL_TABS) expect(emailModeOfTab(t.id)).not.toBeNull()
    expect(emailModeOfTab(null)).toBeNull()
  })
  it('/m/email opens Studio only when it was the last choice', () => {
    expect(emailLanding({ isAdmin: true }, 'studio')).toBe('/m/email/marketing/emails')
    expect(emailLanding({ isAdmin: false }, 'studio')).toBe('/m/email/marketing/emails')
    expect(emailLanding({ isAdmin: true }, undefined)).toBe('/m/email/inbox')
    expect(emailLanding({ isAdmin: true }, 'bogus')).toBe('/m/email/inbox')
  })
})

describe('Email area tabs (the three kinds of mail first, setup behind one tab)', () => {
  it('names the three kinds of mail — personal, marketing, transactional — then Contacts, Setup and the settings', () => {
    expect(EMAIL_TABS.map((t) => t.label)).toEqual([
      'Personal mail',
      'Marketing',
      'Transactional',
      'Contacts',
      'Setup',
      'Mailboxes',
      'Reputation',
    ])
    expect(EMAIL_SETUP_TABS.map((t) => t.label)).toEqual([
      'Account',
      'Senders',
      'Templates',
      'Layouts',
      'Logs',
      'Suppression',
      'API',
      'Webhooks',
    ])
  })
  it('Marketing mail holds the builder emails, the campaigns that send them, the lists, the flows on them and what they sent', () => {
    expect(EMAIL_MARKETING_TABS).toEqual([
      { id: 'emails', label: 'Emails', href: '/m/email/marketing/emails', match: ['/m/email/marketing/emails'] },
      { id: 'campaigns', label: 'Campaigns', href: '/m/email/marketing/campaigns' },
      { id: 'design', label: 'Design', href: '/m/email/marketing/design' },
      {
        id: 'lists',
        label: 'Lists',
        href: '/m/email/marketing/lists',
        match: ['/m/email/marketing/lists'],
      },
      { id: 'flows', label: 'Flows', href: '/m/email/marketing/flows' },
      { id: 'sent', label: 'Sent', href: '/m/email/marketing/sent' },
      { id: 'overview', label: 'Overview', href: '/m/email/marketing/overview' },
    ])
    expect(EMAIL_TABS.find((t) => t.id === 'marketing')).toEqual({
      id: 'marketing',
      label: 'Marketing',
      href: '/m/email/marketing/emails',
      match: ['/m/email/marketing'],
    })
  })
  it('what was sent is for the owner and admins only; every member sees the emails, campaigns, lists and flows', () => {
    expect(emailMarketingTabs({ isAdmin: true }).map((t) => t.id)).toEqual([
      'emails',
      'campaigns',
      'design',
      'lists',
      'flows',
      'sent',
      'overview',
    ])
    expect(emailMarketingTabs({ isAdmin: false }).map((t) => t.id)).toEqual(['emails', 'campaigns', 'design', 'lists', 'flows'])
  })
  it('domains live under Account (no Domains tab since 2026-11-14)', () => {
    expect(EMAIL_SETUP_TABS[0]).toEqual({
      id: 'account',
      label: 'Account',
      href: '/m/email/setup',
      match: ['/m/email/domains'],
    })
  })
  it('Personal mail (the inbox) is where /m/email lands; Transactional mail is for the owner and admins only', () => {
    expect(EMAIL_TABS[0]).toEqual({
      id: 'inbox',
      label: 'Personal mail',
      href: '/m/email/inbox',
      match: ['/m/email/inbox'],
    })
    expect(EMAIL_TABS[2]).toEqual({
      id: 'transactional',
      label: 'Transactional',
      href: '/m/email/transactional',
    })
    expect(emailTabs({ isAdmin: true }).map((t) => t.id)).toEqual([
      'inbox',
      'marketing',
      'transactional',
      'people',
      'setup',
      'mailboxes',
      'reputation',
    ])
    expect(emailTabs({ isAdmin: false }).map((t) => t.id)).toEqual([
      'inbox',
      'marketing',
      'people',
      'setup',
      'mailboxes',
      'reputation',
    ])
  })
  it('has a Contacts tab (the people you know) — Contacts lives inside Email', () => {
    expect(EMAIL_TABS.find((t) => t.id === 'people')).toEqual({
      id: 'people',
      label: 'Contacts',
      href: '/m/email/people',
    })
  })
  it.each([
    ['/m/email/transactional', 'transactional'],
    ['/m/email/inbox', 'inbox'],
    ['/m/email/inbox/attachments/1', 'inbox'],
    ['/m/email/marketing/lists', 'marketing'],
    ['/m/email/marketing/lists/abc', 'marketing'],
    ['/m/email/marketing/flows/1', 'marketing'],
    ['/m/email/marketing/sent', 'marketing'],
    ['/m/email/people', 'people'],
    ['/m/email/people/new', 'people'],
    ['/m/email/people/abc', 'people'],
    ['/m/email/setup', 'setup'],
    ['/m/email/domains/1', 'setup'],
    ['/m/email/senders', 'setup'],
    ['/m/email/mailboxes', 'mailboxes'],
    ['/m/email/templates/1', 'setup'],
    ['/m/email/layouts', 'setup'],
    ['/m/email/logs/1', 'setup'],
    ['/m/email/suppression', 'setup'],
    ['/m/email/reputation', 'reputation'],
    ['/m/email/api', 'setup'],
  ] as const)('%s → %s', (path, id) => {
    expect(currentAreaTab(EMAIL_TABS, path)).toBe(id)
  })
  it.each([
    ['/m/email/setup', 'account'],
    ['/m/email/domains/1', 'account'],
    ['/m/email/domains', 'account'],
    ['/m/email/logs/1', 'logs'],
    ['/m/email/api', 'api'],
  ] as const)('setup section %s → %s', (path, id) => {
    expect(currentAreaTab(EMAIL_SETUP_TABS, path)).toBe(id)
  })
  it.each([
    ['/m/email/marketing/emails/1', 'emails'],
    ['/m/email/marketing/lists', 'lists'],
    ['/m/email/marketing/lists/abc', 'lists'],
    ['/m/email/marketing/flows', 'flows'],
    ['/m/email/marketing/flows/1', 'flows'],
    ['/m/email/marketing/sent', 'sent'],
  ] as const)('marketing section %s → %s', (path, id) => {
    expect(currentAreaTab(EMAIL_MARKETING_TABS, path)).toBe(id)
  })
})
