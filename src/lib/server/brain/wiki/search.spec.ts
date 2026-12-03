import { describe, expect, it } from 'vitest'
import { pageEmbeddingText, rrfFuse, WIKI_EMBED_CHARS } from './search'

describe('wiki search helpers', () => {
  it('fuses ranked lists by reciprocal rank; an id in both lists beats one in a single list', () => {
    const fused = rrfFuse([
      ['a', 'b', 'c'],
      ['c', 'd'],
    ])
    expect(fused.map((f) => f.id)).toEqual(['c', 'a', 'b', 'd'])
    expect(fused[0]).toEqual({ id: 'c', score: 1 / 63 + 1 / 61, ranks: [3, 1] })
    expect(fused.find((f) => f.id === 'd')!.ranks).toEqual([null, 2])
  })

  it('embeds title, index line and body, cut to the embedding size', () => {
    expect(pageEmbeddingText({ title: 'T', indexLine: 'L', body: 'B' })).toBe('T\nL\n\nB')
    expect(pageEmbeddingText({ title: 'T', indexLine: 'L', body: 'x'.repeat(20_000) })).toHaveLength(WIKI_EMBED_CHARS)
  })
})
