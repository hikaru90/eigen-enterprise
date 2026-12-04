import { describe, expect, it } from 'vitest'
import { activeBrainLink, activeMemorySurfaceTab, BRAIN_LINKS, MEMORY_TABS, memorySection } from './memory-surface-nav'

describe('MEMORY_TABS', () => {
  it('is the Projects area: Tasks · Projects, nothing else (wish b3333130 + 1010d6d6)', () => {
    expect(MEMORY_TABS.map((t) => [t.id, t.label(), t.href])).toEqual([
      ['tasks', 'Tasks', '/m/memory/tasks'],
      ['projects', 'Projects', '/m/memory/projects'],
    ])
  })

  it('has no Questions tab (questions moved to Messages), no Reminders tab and no brain tab', () => {
    for (const href of ['/m/memory/questions', '/m/memory/reminders', '/m/memory/capture', '/m/memory/notes', '/m/memory'])
      expect(MEMORY_TABS.some((t) => t.href === href)).toBe(false)
  })

  it('every tab explains itself in one line', () => {
    expect(Object.fromEntries(MEMORY_TABS.map((t) => [t.id, t.description()]))).toEqual({
      tasks: 'Everything assigned to you, and where it comes from.',
      projects: 'An outcome with several steps.',
    })
    for (const tab of MEMORY_TABS) expect(tab.description()).not.toContain('\n')
  })
})

describe('activeMemorySurfaceTab', () => {
  it.each([
    ['/m/memory/tasks', 'tasks'],
    ['/m/memory/projects', 'projects'],
    ['/m/memory/projects/roadmap', 'projects'],
    ['/m/memory/projects/7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f60', 'projects'],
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
    ['/m/memory/questions', 'questions'],
    ['/m/memory/reminders', 'reminders'],
  ])('%s is in the %s section', (path, section) => {
    expect(memorySection(path)).toBe(section)
  })
})

describe('BRAIN_LINKS', () => {
  it('the Company brain page links its own pages: what it knows, what it took in, its settings', () => {
    expect(BRAIN_LINKS.map((l) => [l.id, l.label(), l.href])).toEqual([
      ['knows', 'What the brain knows', '/m/memory/capture'],
      ['intake', 'What the brain took in', '/m/memory/capture/intake'],
      ['settings', 'Settings', '/m/memory/settings'],
    ])
  })
})

describe('activeBrainLink', () => {
  it.each([
    ['/m/memory/capture', 'knows'],
    ['/m/memory/capture/intake', 'intake'],
    ['/m/memory/settings/', 'settings'],
    ['/m/memory/tasks', null],
  ])('%s -> %s', (path, id) => {
    expect(activeBrainLink(path)).toBe(id)
  })
})
