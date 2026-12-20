import { describe, expect, it } from 'vitest'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import { activeBrainLink, activeMemorySurfaceTab, BRAIN_LINKS, brainLinks, MEMORY_TABS, memorySection } from './memory-surface-nav'

describe('MEMORY_TABS', () => {
  it('is the Projects area: Projects and Tasks tabs (owner 2026-12-20)', () => {
    expect(MEMORY_TABS.map((t) => [t.id, t.label(), t.href])).toEqual([
      ['projects', 'Projects', '/m/memory/projects'],
      ['tasks', 'Tasks', '/m/memory/tasks'],
    ])
  })

  it('has no Questions tab (questions moved to Messages), no Reminders tab and no brain tab', () => {
    for (const href of ['/m/memory/questions', '/m/memory/reminders', '/m/memory/capture', '/m/memory/notes', '/m/memory'])
      expect(MEMORY_TABS.some((t) => t.href === href)).toBe(false)
  })

  it('every tab explains itself in one line', () => {
    expect(Object.fromEntries(MEMORY_TABS.map((t) => [t.id, t.description()]))).toEqual({
      projects: 'An outcome with several steps.',
      tasks: 'One step someone does.',
    })
    for (const tab of MEMORY_TABS) expect(tab.description()).not.toContain('\n')
  })
})

describe('activeMemorySurfaceTab', () => {
  it.each([
    ['/m/memory/projects', 'projects'],
    ['/m/memory/projects/roadmap', 'projects'],
    ['/m/memory/projects/7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f60', 'projects'],
    ['/m/memory/tasks', 'tasks'],
  ])('%s -> %s', (path, tab) => {
    expect(activeMemorySurfaceTab(path)).toBe(tab)
  })

  it('has no tab outside the tabs', () => {
    for (const path of ['/m/memory', '/m/memory/capture', '/m/memory/settings', '/m/memory/questions', '/m/memory/reminders', '/m/memoryx', '/m/website'])
      expect(activeMemorySurfaceTab(path)).toBeNull()
  })
})

describe('memorySection', () => {
  it.each([
    ['/m/memory/tasks', 'projects'],
    ['/m/memory/projects/abc', 'projects'],
    ['/m/memory/capture', 'brain'],
    ['/m/memory/capture/intake', 'brain'],
    ['/m/memory/settings', 'brain'],
    ['/m/memory/overview', 'brain'],
    ['/m/memory/questions', 'questions'],
    ['/m/memory/reminders', 'reminders'],
  ])('%s is in the %s section', (path, section) => {
    expect(memorySection(path)).toBe(section)
  })
})

describe('BRAIN_LINKS', () => {
  it('the Company brain page links its own pages: what it knows, what it took in, the wiki, its settings', () => {
    expect(BRAIN_LINKS.map((l) => [l.id, l.label(), l.href])).toEqual([
      ['knows', 'What the brain knows', '/m/memory/capture'],
      ['intake', 'What the brain took in', '/m/memory/capture/intake'],
      ['wiki', 'Wiki', '/m/memory/wiki'],
      ['overview', 'Overview', '/m/memory/overview'],
      ['settings', 'Settings', '/m/memory/settings'],
    ])
  })

  // Owner, 2026-12-04: the brain's overview is for admins (company.manage); a member is never offered it.
  it('offers the Overview only to someone who may manage the company', () => {
    const caps = (manage: boolean) => Object.fromEntries(CAPABILITIES.map((c) => [c, c === 'company.manage' ? manage : false])) as Capabilities
    expect(brainLinks(caps(true)).map((l) => l.id)).toEqual(['knows', 'intake', 'wiki', 'overview', 'settings'])
    expect(brainLinks(caps(false)).map((l) => l.id)).toEqual(['knows', 'intake', 'wiki', 'settings'])
  })
})

describe('activeBrainLink', () => {
  it.each([
    ['/m/memory/capture', 'knows'],
    ['/m/memory/capture/intake', 'intake'],
    ['/m/memory/settings/', 'settings'],
    ['/m/memory/overview', 'overview'],
    ['/m/memory/tasks', null],
  ])('%s -> %s', (path, id) => {
    expect(activeBrainLink(path)).toBe(id)
  })
})
