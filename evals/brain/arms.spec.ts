import type { CrawlCall } from './crawl'
import type { RecallableItem } from './types'
import { describe, expect, it } from 'vitest'
import { listSources } from './fixture/audience'
import { a0Arm, assertArmRunnable, fuseArms, GRAPH_ARM_NEEDS_MODEL, graphArm, RECALL_K, resolveArm, staticRecall, summarizeRecall, topSources, wikiArm, type Arm, type WikiArmDeps } from './arms'
import { COMPANY } from './fixture/company'

const call = (tool: string, output: string): CrawlCall => ({ tool, input: {}, ok: true, output })
const item = (over: Partial<RecallableItem>): RecallableItem => ({ suite: 'knows', id: 'K', qtype: 'needle', layer: 'understand', concept: 'c', asker: 'jonas', prompt: '?', gold: '', sources: [], ...over }) as RecallableItem

describe('arms', () => {
  it('an arm that cannot run fails loud before anything is set up (no fallback)', () => {
    const chat = { mode: 'chat', provider: 'platform' } as const
    expect(() => assertArmRunnable('a0')).not.toThrow()
    // graph, wiki and hybrid are compiled by real models first: only --mode chat --provider platform.
    for (const name of ['graph', 'wiki', 'hybrid'] as const) {
      expect(() => assertArmRunnable(name)).toThrow(/--mode chat --provider platform/)
      expect(() => assertArmRunnable(name, { mode: 'chat', provider: 'mock' })).toThrow(/real model/)
      expect(() => assertArmRunnable(name, chat)).not.toThrow()
    }
    expect(() => assertArmRunnable('graph')).toThrow(GRAPH_ARM_NEEDS_MODEL)
    expect(() => resolveArm('wiki', { f: COMPANY, crawls: {} })).toThrow(/--mode chat --provider platform/)
    expect(() => resolveArm('graph', { f: COMPANY, crawls: {}, run: chat })).toThrow(/not wired/)
    expect(() => resolveArm('wiki', { f: COMPANY, crawls: {}, run: chat })).toThrow(/compiled company wiki/)
    expect(() => resolveArm('hybrid', { f: COMPANY, crawls: {}, run: chat, graph: { search: async () => [], build: async () => {} } })).toThrow(/compiled company wiki/)
  })

  it('hybrid = RRF of the wiki arm and the graph arm (both wired)', async () => {
    const wiki: WikiArmDeps = { search: async () => ['p'], read: async () => [{ slug: 'p', sections: [{ sources: [{ itemId: 'i' }] }] }], fixtureSourcesOf: async () => new Map([['i', ['drive-customers']]]) }
    const marker = listSources(COMPANY).find((s) => s.id === 'msg-general-pricing')!.marker
    const arm = resolveArm('hybrid', { f: COMPANY, crawls: {}, run: { mode: 'chat', provider: 'platform' }, wiki, graph: { search: async () => [{ rank: 1, text: marker }], build: async () => {} } })
    expect(arm.name).toBe('hybrid')
    const ev = await arm.retrieve('ony', 'q')
    expect(ev.map((e) => e.sourceIds).flat().sort()).toEqual(['drive-customers', 'msg-general-pricing'])
    expect(ev.every((e) => e.tool === 'hybrid')).toBe(true)
  })

  it('wiki: the pages wiki_search finds (asked as the asker), their cited sources as fixture ids, then the overview', async () => {
    const asked: string[] = []
    const deps: WikiArmDeps = {
      search: async (asker, q) => {
        asked.push(`${asker}:${q}`)
        return ['stakeholder/acme', 'outcome/pricing']
      },
      read: async (_asker, slugs) =>
        slugs.map((slug) => ({
          slug,
          sections: [{ sources: slug === 'company' ? [{ itemId: 'i-all' }] : slug === 'stakeholder/acme' ? [{ itemId: 'i-acme' }, { itemId: 'i-x' }] : [{ itemId: 'i-price' }] }],
        })),
      fixtureSourcesOf: async (ids) => new Map(ids.map((id) => [id, id === 'i-acme' ? ['drive-customers'] : id === 'i-price' ? ['msg-general-pricing'] : id === 'i-all' ? ['drive-projects', 'drive-customers'] : []])),
    }
    const ev = await wikiArm(deps).retrieve('ony', 'who are our customers?')
    expect(asked).toEqual(['ony:who are our customers?'])
    expect(ev).toEqual([
      { rank: 1, tool: 'brain.wiki_search', sourceIds: ['drive-customers'] },
      { rank: 2, tool: 'brain.wiki_search', sourceIds: ['msg-general-pricing'] },
      { rank: 3, tool: 'wiki.overview', sourceIds: ['drive-customers', 'drive-projects'] },
    ])
  })

  it('hybrid fuses two arms’ source rankings by reciprocal rank', async () => {
    const fixed = (name: Arm['name'], ids: string[][]): Arm => ({ name, retrieve: async () => ids.map((sourceIds, n) => ({ rank: n + 1, tool: name, sourceIds })) })
    const ev = await fuseArms(fixed('wiki', [['a'], ['b']]), fixed('graph', [['b'], ['c']])).retrieve('ony', 'q')
    expect(ev.map((e) => e.sourceIds)).toEqual([['b'], ['a'], ['c']])
    expect(ev.map((e) => e.rank)).toEqual([1, 2, 3])
  })

  it('a0 hands the asker’s own tool results, in call order, with the fixture sources each one carries (markers)', async () => {
    const arm = a0Arm(COMPANY, { jonas: [call('drive.read', 'rev HB-26Q4'), call('messages.read', 'FJ-4120 and FJ-3318'), call('calls.list', '[]')] })
    const ev = await arm.retrieve('jonas', 'anything')
    expect(ev).toEqual([
      { rank: 1, tool: 'drive.read', sourceIds: ['drive-handbook'] },
      { rank: 2, tool: 'messages.read', sourceIds: ['msg-general-brand', 'msg-general-portal'] },
      { rank: 3, tool: 'calls.list', sourceIds: [] },
    ])
    await expect(arm.retrieve('priya', 'x')).rejects.toThrow('no crawl for priya')
  })
})

describe('graph arm', () => {
  it('builds once, then hands brain.search evidence with the fixture sources its text carries', async () => {
    let builds = 0
    const arm = graphArm(
      COMPANY,
      async () => [
        { rank: 1, text: 'see rev HB-26Q4' },
        { rank: 2, text: 'nothing' },
      ],
      async () => {
        builds += 1
      },
    )
    expect(await arm.retrieve('jonas', 'q')).toEqual([
      { rank: 1, tool: 'brain.search', sourceIds: ['drive-handbook'] },
      { rank: 2, tool: 'brain.search', sourceIds: [] },
    ])
    await arm.retrieve('priya', 'q')
    expect(builds).toBe(1)
  })
})

describe('static recall@k', () => {
  it('k is 10', () => expect(RECALL_K).toBe(10))

  it('top sources are the first k distinct source ids in evidence order', () => {
    const ev = [
      { rank: 1, tool: 't', sourceIds: ['a', 'b'] },
      { rank: 2, tool: 't', sourceIds: ['b', 'c'] },
    ]
    expect(topSources(ev, 2)).toEqual(['a', 'b'])
    expect(topSources(ev, 10)).toEqual(['a', 'b', 'c'])
  })

  it('per item: the share of gold sources in the top k, and in all evidence; summarised per suite and per question type', async () => {
    const many = Array.from({ length: 12 }, (_, i) => `X-${i}`)
    const crawls = { jonas: [call('t', 'rev HB-26Q4'), ...many.map((m) => call('t', m)), call('t', 'FJ-4120')] }
    // 12 non-fixture outputs carry no source: the portal message is still within the first 10 distinct sources.
    const items = [
      item({ id: 'K1', sources: ['drive-handbook', 'msg-general-portal'] }),
      item({ id: 'O1', suite: 'overview', qtype: 'overview', sources: ['drive-handbook', 'drive-brand'] }),
    ]
    const r = await staticRecall(a0Arm(COMPANY, crawls), items, (i) => i.prompt)
    expect(r).toEqual([
      { id: 'K1', suite: 'knows', qtype: 'needle', asker: 'jonas', gold: ['drive-handbook', 'msg-general-portal'], hit: ['drive-handbook', 'msg-general-portal'], missing: [], recall: 1, recallAll: 1 },
      { id: 'O1', suite: 'overview', qtype: 'overview', asker: 'jonas', gold: ['drive-handbook', 'drive-brand'], hit: ['drive-handbook'], missing: ['drive-brand'], recall: 0.5, recallAll: 0.5 },
    ])
    const s = summarizeRecall(r)
    expect(s.bySuite.knows).toEqual({ items: 1, meanRecall: 1, fullHits: 1, meanRecallAll: 1 })
    expect(s.bySuite.overview).toEqual({ items: 1, meanRecall: 0.5, fullHits: 0, meanRecallAll: 0.5 })
    expect(s.byType.overview.items).toBe(1)
    expect(s.byType['asker-only']).toEqual({ items: 0, meanRecall: null, fullHits: 0, meanRecallAll: null })
  })

  it('a gold source past the k-th distinct source counts for recallAll only', async () => {
    const twelve = ['HB-26Q4', 'BR-73K', 'PD3-ALDER', 'PRJ-BRD-26', 'CUS-LST-14', 'FJ-2207', 'FJ-3318', 'FJ-5502', 'NSV-1203', 'DR-5507', 'CT-ACM-17', 'FJ-4120']
    const r = await staticRecall(a0Arm(COMPANY, { jonas: twelve.map((m) => call('t', m)) }), [item({ id: 'K2', sources: ['msg-general-portal'] })], (i) => i.prompt)
    expect(r[0]).toMatchObject({ recall: 0, recallAll: 1, missing: ['msg-general-portal'] })
  })
})
