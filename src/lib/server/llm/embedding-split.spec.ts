import { describe, expect, it } from 'vitest'
import { embedOneByOne, mergeEmbeddingBodies } from './embedding-split'

describe('embedOneByOne', () => {
  it('sends every text as its own request and returns the vectors in input order', async () => {
    const seen: string[] = []
    const body = (await embedOneByOne(['a', 'b', 'c'], async (t) => {
      seen.push(t)
      await new Promise((r) => setTimeout(r, t === 'a' ? 5 : 0))
      return { object: 'list', model: 'm', data: [{ object: 'embedding', index: 0, embedding: [t.charCodeAt(0)] }], usage: { prompt_tokens: 1, total_tokens: 1 } }
    }, 2)) as { data: Array<{ index: number; embedding: number[] }>; usage: { total_tokens: number } }
    expect(seen.sort()).toEqual(['a', 'b', 'c'])
    expect(body.data.map((d) => [d.index, d.embedding[0]])).toEqual([[0, 97], [1, 98], [2, 99]])
    expect(body.usage.total_tokens).toBe(3)
  })

  it('fails loud when one request fails', async () => {
    await expect(embedOneByOne(['a', 'b'], async (t) => {
      if (t === 'b') throw new Error('LLM HTTP 400')
      return { data: [{ embedding: [1] }] }
    })).rejects.toThrow('LLM HTTP 400')
  })

  it('after a failure starts no further request and settles only when the ones in flight have', async () => {
    const started: string[] = []
    let slowDone = false
    await expect(embedOneByOne(['fail', 'slow', 'c', 'd'], async (t) => {
      started.push(t)
      if (t === 'fail') throw new Error('LLM HTTP 400')
      await new Promise((r) => setTimeout(r, 10))
      if (t === 'slow') slowDone = true
      return { data: [{ embedding: [1] }] }
    }, 2)).rejects.toThrow('LLM HTTP 400')
    expect(slowDone).toBe(true)
    expect(started).toEqual(['fail', 'slow'])
  })
})

describe('mergeEmbeddingBodies', () => {
  it('refuses a body that does not hold exactly one vector', () => {
    expect(() => mergeEmbeddingBodies([{ data: [] }])).toThrow(/one vector/)
  })
})
