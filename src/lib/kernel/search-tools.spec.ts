import type { ToolContext } from './types'
import { describe, expect, it, vi } from 'vitest'
import {
  createSearchTools,
  rankQuickSearch,
  type QuickSearchEntry,
  type QuickSearchPort,
} from './search-tools'

const ctx: ToolContext = {
  principal: { id: 'ann', kind: 'human', roles: ['member'] },
  requestId: 'r',
}

const e = (
  kind: QuickSearchEntry['kind'],
  title: string,
  href: string,
  subtitle: string | null = null,
): QuickSearchEntry => ({
  kind,
  id: `${kind}:${href}`,
  title,
  subtitle,
  href,
})

const entries: QuickSearchEntry[] = [
  e('feature', 'AI usage', '/settings/ai-usage'),
  e('feature', 'Passkeys & sessions', '/settings/passkeys'),
  e('module', 'Calendar', '/calendar'),
  e('module', 'Messages', '/messages'),
  e('person', 'Anna Müller', '/settings/org/u1', 'Member · Sales'),
  e('person', 'Max Kalender', '/settings/org/u2', 'AI co-worker'),
  e('person', 'Jo Acme', '/m/email/people/c1', 'Contact · Acme GmbH'),
  e('brain', 'Company brain', '/m/memory/capture'),
]

describe('rankQuickSearch', () => {
  it('matches a module by its other-language name as well as by its title (wish: translated modules in ⌘K)', () => {
    const drive: QuickSearchEntry = { ...e('module', 'Ablage', '/drive'), aliases: ['Drive'] }
    expect(rankQuickSearch([drive], 'abla', 8)).toEqual([drive])
    expect(rankQuickSearch([drive], 'Drive', 8)).toEqual([drive])
    expect(rankQuickSearch([drive], 'kalender', 8)).toEqual([])
  })

  it('an empty query finds nothing', () => {
    expect(rankQuickSearch(entries, '   ', 10)).toEqual([])
  })

  it('matches titles case- and accent-insensitively', () => {
    expect(rankQuickSearch(entries, 'mull', 10).map((r) => r.title)).toEqual(['Anna Müller'])
  })

  it('ranks a title prefix before a word start before a substring', () => {
    expect(rankQuickSearch(entries, 'mü', 10).map((r) => r.title)).toEqual(['Anna Müller'])
    expect(rankQuickSearch(entries, 'm', 4).map((r) => r.title)).toEqual([
      'Messages',
      'Max Kalender',
      'Anna Müller',
      'Jo Acme',
    ])
    expect(rankQuickSearch(entries, 'cal', 10).map((r) => r.title)).toEqual(['Calendar'])
    const s = rankQuickSearch(entries, 'ess', 10).map((r) => r.title)
    expect(s).toEqual(['Passkeys & sessions', 'Messages'])
  })

  it('a subtitle match counts after every title match', () => {
    expect(rankQuickSearch(entries, 'acme', 10).map((r) => r.title)).toEqual(['Jo Acme'])
    expect(rankQuickSearch(entries, 'sales', 10).map((r) => r.title)).toEqual(['Anna Müller'])
  })

  it('finds the company brain', () => {
    expect(rankQuickSearch(entries, 'brain', 10)).toEqual([entries[7]])
  })

  it('keeps at most `limit` results', () => {
    expect(rankQuickSearch(entries, 'a', 3)).toHaveLength(3)
  })
})

describe('search.quick', () => {
  it('is a read tool for people and the agent that ranks the caller’s sources', async () => {
    const sources = vi.fn<QuickSearchPort['sources']>(async () => entries)
    const [tool] = createSearchTools({ port: { sources } })
    expect(tool.name).toBe('search.quick')
    expect(tool.module).toBe('kernel')
    expect(tool.auditClass).toBe('read')
    expect(tool.permission.roles).toEqual(expect.arrayContaining(['admin', 'member', 'agent']))
    const out = await tool.handler(ctx, tool.inputSchema.parse({ query: 'cal' }))
    expect(sources).toHaveBeenCalledWith(ctx)
    expect(tool.outputSchema!.parse(out)).toEqual({ results: [entries[2]] })
  })

  it('refuses an empty query', () => {
    const [tool] = createSearchTools({ port: { sources: async () => [] } })
    expect(() => tool.inputSchema.parse({ query: '' })).toThrow()
  })
})
