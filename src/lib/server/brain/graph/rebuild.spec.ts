import { describe, expect, it } from 'vitest'
import type { ContentProjection } from './age'
import { rebuildGraphProjection, type GraphRebuildSource } from './rebuild'

const content = (id: string, entities: string[]): ContentProjection => ({
  contentId: id,
  itemId: `item-${id}`,
  accessKeys: ['*'],
  entities: entities.map((e) => ({ id: e, kind: 'person', label: e })),
  activity: [],
})

function source(all: ContentProjection[]) {
  const calls: string[] = []
  const src: GraphRebuildSource = {
    clear: async () => void calls.push('clear'),
    contents: async (after, limit) => {
      calls.push(`page:${after}`)
      return all.filter((c) => after === null || c.contentId > after).slice(0, limit)
    },
  }
  return { src, calls }
}

describe('rebuildGraphProjection (company_brain from the Postgres rows)', () => {
  it('empties the graph first, then projects every content page by page, counting contents and distinct entities', async () => {
    const all = [content('a', ['e1', 'e2']), content('b', ['e2']), content('c', ['e3'])]
    const { src, calls } = source(all)
    const projected: string[] = []
    const r = await rebuildGraphProjection(src, { upsertContent: async (p) => void projected.push(p.contentId) }, 2)
    expect(calls).toEqual(['clear', 'page:null', 'page:b'])
    expect(projected).toEqual(['a', 'b', 'c'])
    expect(r).toEqual({ contents: 3, entities: 3 })
  })

  it('is idempotent: a second run projects the same contents again from an empty graph', async () => {
    const all = [content('a', ['e1'])]
    const { src, calls } = source(all)
    const projected: string[] = []
    const up = { upsertContent: async (p: ContentProjection) => void projected.push(p.contentId) }
    const first = await rebuildGraphProjection(src, up)
    const second = await rebuildGraphProjection(src, up)
    expect(second).toEqual(first)
    expect(calls.filter((c) => c === 'clear')).toHaveLength(2)
    expect(projected).toEqual(['a', 'a'])
  })

  it('an empty brain leaves an empty graph', async () => {
    const { src } = source([])
    expect(await rebuildGraphProjection(src, { upsertContent: async () => {} })).toEqual({ contents: 0, entities: 0 })
  })

  it('fails loud when a projection write fails', async () => {
    const { src } = source([content('a', [])])
    await expect(rebuildGraphProjection(src, { upsertContent: async () => Promise.reject(new Error('age down')) })).rejects.toThrow('age down')
  })
})
