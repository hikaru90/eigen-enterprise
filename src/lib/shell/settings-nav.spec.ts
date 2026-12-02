import { describe, expect, it } from 'vitest'
import { CAPABILITIES, canOpen, type Capabilities } from '$lib/access/capabilities'
import { currentSettingsSection, SETTINGS_SECTIONS, settingsSections } from './settings-nav'

const caps = (granted: readonly string[]) =>
  Object.fromEntries(CAPABILITIES.map((c) => [c, granted.includes(c)])) as Capabilities

const owner = caps(CAPABILITIES)
const admin = caps(CAPABILITIES.filter((c) => c !== 'backups.manage' && c !== 'export.manage'))
const member = caps([])

describe('settings sub-navigation', () => {
  it('holds only company-wide sections (rule 3), in one order', () => {
    expect(settingsSections(admin).map((s) => s.name)).toEqual([
      'Account',
      'Domains',
      'AI provider',
      'AI usage',
      'Passkeys & sessions',
      'API keys',
      'Company brain',
      'Brand',
      'Plugins',
      'Updates',
    ])
    expect(settingsSections(owner).map((s) => s.id).slice(-2)).toEqual(['backups', 'export'])
  })
  it('links the company brain settings and Brand, which have no sidebar entry (wishes b3333130, 95027aca)', () => {
    expect(settingsSections(member).filter((s) => s.id === 'company-brain' || s.id === 'brand').map((s) => s.href)).toEqual(
      ['/m/memory/settings', '/brand'].filter((h) => canOpen(member, h as never)),
    )
    expect(SETTINGS_SECTIONS.find((s) => s.id === 'company-brain')?.href).toBe('/m/memory/settings')
    expect(SETTINGS_SECTIONS.find((s) => s.id === 'brand')?.href).toBe('/brand')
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
    expect(settingsSections(member).map((s) => s.id)).toEqual(['account', 'llm', 'ai-usage', 'passkeys', 'api-keys', 'company-brain', 'brand'])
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
    ['/settings/org', null],
    ['/settings/members', null],
    ['/settings/coworkers', null],
    ['/settings/extensions', null],
  ])('%s -> %s', (path, id) => {
    expect(currentSettingsSection(path)).toBe(id)
  })
})
