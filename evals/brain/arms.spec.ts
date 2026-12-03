import type { CrawlCall } from './crawl'
import type { RecallableItem } from './types'
import { describe, expect, it } from 'vitest'
import { a0Arm, assertArmBuilt, GRAPH_ARM_NEEDS_MODEL, graphArm, RECALL_K, resolveArm, staticRecall, summarizeRecall, topSources } from './arms'
import { COMPANY } from './fixture/company'

const call = (tool: string, output: string): CrawlCall => ({ tool, input: {}, ok: true, output })
const item = (over: Partial<RecallableItem>): RecallableItem => ({ suite: 'knows', id: 'K', qtype: 'needle', layer: 'understand', concept: 'c', asker: 'jonas', prompt: '?', gold: '', sources: [], ...over }) as RecallableItem

describe('arms', () => {
  it('a0 and graph are built; graph needs a real model; the others fail loud with the milestone that builds them (no fallback)', () => {
    expect(() => assertArmBuilt('a0')).not.toThrow()
    expect(() => assertArmBuilt('graph')).toThrow(GRAPH_ARM_NEEDS_MODEL)
    expect(() => assertArmBuilt('graph', { mode: 'chat', provider: 'mock' })).toThrow(GRAPH_ARM_NEEDS_MODEL)
    expect(() => assertArmBuilt('graph', { mode: 'chat', provider: 'platform' })).not.toThrow()
    expect(() => resolveArm('graph', { f: COMPANY, crawls: {}, run: { mode: 'chat', provider: 'platform' } })).toThrow(/not wired/)
    expect(() => assertArmBuilt('wiki')).toThrow('arm wiki not built yet (W4)')
    expect(() => assertArmBuilt('hybrid')).toThrow('arm hybrid not built yet (W2/W4)')
    expect(() => resolveArm('wiki', { f: COMPANY, crawls: {} })).toThrow('arm wiki not built yet (W4)')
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
