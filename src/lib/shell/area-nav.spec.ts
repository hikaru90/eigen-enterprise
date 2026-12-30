import { describe, expect, it } from 'vitest'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import { ASSISTANT_TABS, BRAND_TABS, DRIVE_TABS, WEBSITE_TABS, currentAreaTab, openableTabs } from './area-nav'

describe('area sub-navigation (one page frame)', () => {
  it('lists the tabs of each area in one order', () => {
    expect(ASSISTANT_TABS.map((t) => t.label)).toEqual(['Conversations', 'Activity'])
    expect(WEBSITE_TABS.map((t) => t.label)).toEqual(['Apps', 'Site', 'Settings'])
    expect(BRAND_TABS.map((t) => t.label)).toEqual(['Guideline', 'Personas', 'Design system', 'Material', 'Social', 'Video', 'Extract'])
    expect(DRIVE_TABS.map((t) => t.label)).toEqual(['My drive', 'Shared with me', 'Trash'])
  })
  it.each([
    [ASSISTANT_TABS, '/assistant', 'conversations'],
    [ASSISTANT_TABS, '/assistant/48', 'conversations'],
    [ASSISTANT_TABS, '/assistant/activity', 'activity'],
    [ASSISTANT_TABS, '/assistant/activity/', 'activity'],
    [WEBSITE_TABS, '/m/website', 'apps'],
    [WEBSITE_TABS, '/m/website/apps/new', 'apps'],
    [WEBSITE_TABS, '/m/website/apps/blog', 'apps'],
    [WEBSITE_TABS, '/m/website/site', 'site'],
    [WEBSITE_TABS, '/m/website/settings', 'settings'],
    [BRAND_TABS, '/brand', 'guideline'],
    [BRAND_TABS, '/brand/personas', 'personas'],
    [BRAND_TABS, '/brand/style', 'style'],
    [BRAND_TABS, '/brand/material', 'material'],
    [BRAND_TABS, '/brand/social', 'social'],
    [BRAND_TABS, '/brand/video', 'video'],
    [BRAND_TABS, '/brand/extract', 'extract'],
    [DRIVE_TABS, '/drive', 'mine'],
    [DRIVE_TABS, '/drive/folder/abc', 'mine'],
    [DRIVE_TABS, '/drive/shared', 'shared'],
    [DRIVE_TABS, '/drive/trash', 'trash'],
  ] as const)('%#: %s → current tab', (tabs, path, id) => {
    expect(currentAreaTab(tabs, path)).toBe(id)
  })
  it('returns null outside the area', () => {
    expect(currentAreaTab(BRAND_TABS, '/brand/editor/x')).toBeNull()
    expect(currentAreaTab(ASSISTANT_TABS, '/agent/runs')).toBeNull()
  })
})

describe('area tabs follow the capability set (Contribute 2bda4814)', () => {
  const caps = (granted: boolean): Capabilities =>
    Object.fromEntries(CAPABILITIES.map((c) => [c, granted])) as Capabilities

  it('a member is not offered Brand → Extract (it answers 403); an admin is', () => {
    expect(openableTabs(BRAND_TABS, caps(false)).map((t) => t.id)).toEqual(['guideline', 'personas', 'style', 'material', 'social', 'video'])
    expect(openableTabs(BRAND_TABS, caps(true)).map((t) => t.id)).toEqual(['guideline', 'personas', 'style', 'material', 'social', 'video', 'extract'])
  })
})
