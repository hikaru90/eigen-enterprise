import { describe, expect, it } from 'vitest'
import { CAPABILITIES, canOpen, type Capabilities } from '$lib/access/capabilities'
import { currentSettingsSection, groupedSettingsSections, SETTINGS_SECTIONS, settingsSections } from './settings-nav'

const caps = (granted: readonly string[]) =>
  Object.fromEntries(CAPABILITIES.map((c) => [c, granted.includes(c)])) as Capabilities

const owner = caps(CAPABILITIES)
const admin = caps(CAPABILITIES.filter((c) => c !== 'backups.manage' && c !== 'export.manage'))
const member = caps([])

describe('settings sub-navigation', () => {
  it('groups the sidebar into You, Company and Server, each group in the one order', () => {
    expect(
      groupedSettingsSections(settingsSections(owner, { hosted: false })).map((g) => [g.group, g.sections.map((s) => s.id)]),
    ).toEqual([
      ['you', ['account', 'passkeys', 'secrets', 'skills']],
      ['company', ['domains', 'llm', 'ai-usage', 'api-keys', 'modules', 'drive-storage', 'browser', 'sign-in-apps']],
      ['server', ['security', 'updates', 'cloud-report', 'backups', 'encryption', 'export']],
    ])
  })
  it('leaves out a group with nothing this person may open', () => {
    expect(groupedSettingsSections(settingsSections(member)).map((g) => g.group)).not.toContain('server')
  })
  it('holds only company-wide sections (rule 3), in one order', () => {
    expect(settingsSections(admin).map((s) => s.name)).toEqual([
      'Account',
      'Domains',
      'AI provider',
      'AI usage',
      'Passkeys & sessions',
      'Passwords and keys',
      'Skills',
      'API keys',
      'Modules',
      'Security',
      'Updates',
      'What Cloud sees',
      'Drive storage',
      "Co-workers' browser",
      'Sign-in apps',
    ])
    expect(settingsSections(owner).map((s) => s.id).slice(-3)).toEqual(['backups', 'encryption', 'export'])
  })
  it('hides Sign-in apps on hosted (managed) instances: eigenEnterprise Cloud manages sign-in apps there', () => {
    expect(settingsSections(owner, { hosted: false }).some((s) => s.id === 'sign-in-apps')).toBe(true)
    expect(settingsSections(owner, { hosted: true }).some((s) => s.id === 'sign-in-apps')).toBe(false)
    expect(settingsSections(admin, { hosted: true }).some((s) => s.id === 'sign-in-apps')).toBe(false)
  })
  it('has no Company brain link (86953958: the Ask bar\'s brain icon is the way in) and no Brand link (8a2ddc1d: Brand is under Company)', () => {
    expect(SETTINGS_SECTIONS.some((s) => s.id === 'company-brain' || s.href === '/m/memory/settings')).toBe(false)
    expect(SETTINGS_SECTIONS.some((s) => s.id === 'brand' || s.href === '/brand')).toBe(false)
    expect(currentSettingsSection('/brand')).toBeNull()
    expect(currentSettingsSection('/m/memory/settings')).toBeNull()
  })
  it('has no Approval mode section: the one approval-mode control lives under the chat composer (Contribute a8494cc2)', () => {
    expect(SETTINGS_SECTIONS.some((s) => s.id === 'approvals')).toBe(false)
    expect(currentSettingsSection('/settings/approvals')).toBeNull()
  })
  it("Export is the owner's alone: admins and members never see it", () => {
    expect(settingsSections(admin).some((s) => s.id === 'export')).toBe(false)
    expect(settingsSections(member).some((s) => s.id === 'export')).toBe(false)
    expect(currentSettingsSection('/settings/export')).toBe('export')
  })
  it("Backups is the owner's alone: admins and members never see it", () => {
    expect(settingsSections(admin).some((s) => s.id === 'backups')).toBe(false)
    expect(settingsSections(member).some((s) => s.id === 'backups')).toBe(false)
  })
  it('Plugins (switching plugins on and off) is for the owner and admins', () => {
    expect(SETTINGS_SECTIONS.find((s) => s.id === 'modules')?.href).toBe('/settings/modules')
    expect(settingsSections(owner).some((s) => s.id === 'modules')).toBe(true)
    expect(settingsSections(admin).some((s) => s.id === 'modules')).toBe(true)
    expect(settingsSections(member).some((s) => s.id === 'modules')).toBe(false)
  })
  it('Updates (updating eigenEnterprise on this server) is for the owner and admins', () => {
    expect(settingsSections(owner).some((s) => s.id === 'updates')).toBe(true)
    expect(settingsSections(admin).some((s) => s.id === 'updates')).toBe(true)
    expect(settingsSections(member).some((s) => s.id === 'updates')).toBe(false)
  })
  it('a member sees only the sections they can open', () => {
    expect(settingsSections(member).map((s) => s.id)).toEqual(['account', 'llm', 'ai-usage', 'passkeys', 'secrets', 'skills', 'api-keys'])
  })
  it('every section shown is one the capability set opens (no tab leads to a 403)', () => {
    for (const set of [owner, admin, member]) {
      for (const s of settingsSections(set)) expect(canOpen(set, s.href)).toBe(true)
    }
  })
  it.each([
    ['/settings', 'account'],
    ['/settings/company', null],
    ['/settings/llm/byok/openrouter', 'llm'],
    ['/settings/api-keys', 'api-keys'],
    ['/settings/backups', 'backups'],
    ['/settings/modules', 'modules'],
    ['/settings/updates', 'updates'],
    ['/settings/security', 'security'],
    ['/settings/cloud-report', 'cloud-report'],
    ['/settings/browser', 'browser'],
    ['/settings/org', null],
    ['/settings/members', null],
    ['/settings/coworkers', null],
    ['/settings/extensions', null],
  ])('%s -> %s', (path, id) => {
    expect(currentSettingsSection(path)).toBe(id)
  })
})
