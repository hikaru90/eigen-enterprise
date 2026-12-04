import type { WikiIndexEntry, WikiPageKind, WikiPageView } from './types'
import { describe, expect, it } from 'vitest'
import { buildWikiTurnContext, estimateTokens, WIKI_TURN_BUDGET_TOKENS } from './turn-context'

/** The wiki slice of every turn (plan/phase-brain-wiki.md §4.2, W4): overview + index within a token budget. */
describe('wiki turn context', () => {
  const entry = (slug: string, kind: WikiPageKind, day: number): WikiIndexEntry => ({
    slug,
    kind,
    title: slug.split('/').at(-1)!,
    indexLine: `What ${slug} covers, in one sentence of moderate length.`,
    sourceCount: 2,
    updatedAt: new Date(Date.UTC(2026, 10, day)),
  })
  const overview: WikiPageView = {
    slug: 'company',
    kind: 'company',
    title: 'Company overview',
    indexLine: 'What we do.',
    body: '# Company overview\n\n## What we do {#what}\n\nWe build software.\n\nSources: [^a]\n',
    version: 3,
    entityKey: null,
    sourceCount: 1,
    updatedAt: new Date(Date.UTC(2026, 10, 30)),
  }

  it('is empty when the wiki has no page', () => {
    expect(buildWikiTurnContext({ overview: null, entries: [] })).toEqual({ mode: 'empty', markdown: '', tokens: 0, pages: 0 })
  })

  it('carries the overview page and the full index grouped by kind when it fits', () => {
    const entries = [entry('company', 'company', 30), entry('project/relaunch', 'project', 3), entry('stakeholder/acme', 'stakeholder', 4)]
    const ctx = buildWikiTurnContext({ overview, entries })
    expect(ctx.mode).toBe('full')
    expect(ctx.pages).toBe(3)
    expect(ctx.markdown).toContain('We build software.')
    expect(ctx.markdown).toContain('## project\n- [[project/relaunch]]')
    expect(ctx.markdown).toContain('## stakeholder\n- [[stakeholder/acme]]')
    expect(ctx.markdown.indexOf('## project')).toBeLessThan(ctx.markdown.indexOf('## stakeholder'))
    expect(ctx.markdown).toMatch(/brain\.wiki_read/)
    expect(ctx.tokens).toBe(estimateTokens(ctx.markdown))
    expect(ctx.tokens).toBeLessThanOrEqual(WIKI_TURN_BUDGET_TOKENS)
  })

  it('past the budget: kind sections with counts and how to fetch each, then the most recently updated lines that fit', () => {
    const entries = [
      ...Array.from({ length: 400 }, (_, n) => entry(`project/p${n}`, 'project', 1 + (n % 28))),
      ...Array.from({ length: 50 }, (_, n) => entry(`topic/t${n}`, 'topic', 1)),
      entry('stakeholder/newest', 'stakeholder', 29),
    ]
    const budget = 2_000
    const ctx = buildWikiTurnContext({ overview, entries }, budget)
    expect(ctx.mode).toBe('two-level')
    expect(ctx.tokens).toBeLessThanOrEqual(budget)
    expect(ctx.markdown).toContain('We build software.')
    expect(ctx.markdown).toContain('- project: 400 pages → brain.wiki_index {"kind":"project"}')
    expect(ctx.markdown).toContain('- topic: 50 pages → brain.wiki_index {"kind":"topic"}')
    expect(ctx.markdown).toContain('- stakeholder: 1 page → brain.wiki_index {"kind":"stakeholder"}')
    // The newest line comes first among the recent ones; old topic lines don't fit.
    const recent = ctx.markdown.split('### Recently updated')[1]!
    expect(recent.trim().startsWith('- [[stakeholder/newest]]')).toBe(true)
    expect(recent).not.toContain('[[topic/t0]]')
    expect(ctx.markdown).toMatch(/brain\.wiki_search/)
  })

  it('cuts an overview longer than half the budget and says where the rest is', () => {
    const long = { ...overview, body: `# Company overview\n\n## What {#what}\n\n${'Lots of words here. '.repeat(2_000)}\n\nSources: [^a]\n` }
    const ctx = buildWikiTurnContext({ overview: long, entries: [entry('company', 'company', 30)] }, 1_000)
    expect(ctx.tokens).toBeLessThanOrEqual(1_000)
    expect(ctx.markdown).toContain('brain.wiki_read {"slugs":["company"]}')
  })

  it('refuses a budget too small for the kind sections', () => {
    expect(() => buildWikiTurnContext({ overview, entries: [entry('project/a', 'project', 1)] }, 10)).toThrow(/budget/)
  })
})
