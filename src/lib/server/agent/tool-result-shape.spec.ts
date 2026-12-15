import { describe, expect, it } from 'vitest'
import { clipString, shapeToolResult, shapedResultHint, STRING_FLOOR } from './tool-result-shape'

const BUDGET = 8_000

/** The shaped JSON and the hint line of a shaped result. */
function parts(out: string): { json: unknown; hint: string } {
  const cut = out.lastIndexOf('\n')
  return { json: JSON.parse(out.slice(0, cut)), hint: out.slice(cut + 1) }
}

type Post = { id: string; status: string; caption: string; media: Array<{ id: string }> }

function posts(count: number): { posts: Post[]; total: number } {
  return {
    posts: Array.from({ length: count }, (_, i) => ({
      id: `post-${i}`,
      status: 'draft',
      caption: `Post ${i}: ${'Small teams with clear roles ship faster. '.repeat(20)}`,
      media: [{ id: `m${i}` }],
    })),
    total: count,
  }
}

describe('shapeToolResult (tool results shaped to a budget)', () => {
  it('a result whose JSON fits is its JSON, unchanged', () => {
    expect(shapeToolResult({ a: 1 }, BUDGET)).toBe('{"a":1}')
    expect(shapeToolResult(undefined, BUDGET)).toBe('null')
    const exact = { text: 'y'.repeat(BUDGET - 11) }
    expect(JSON.stringify(exact).length).toBe(BUDGET)
    expect(shapeToolResult(exact, BUDGET)).toBe(JSON.stringify(exact))
  })

  it('a single long text keeps as much of the budget as fits, its head intact, the rest counted', () => {
    const doc = { id: 'f1', name: 'Handbook.md', content: 'abcdefghij'.repeat(2_500) }
    const out = shapeToolResult(doc, BUDGET)
    expect(out.length).toBeLessThanOrEqual(BUDGET)
    expect(out.length).toBeGreaterThan(BUDGET - 20)
    const { json, hint } = parts(out)
    const shaped = json as typeof doc
    expect(shaped.id).toBe('f1')
    expect(shaped.name).toBe('Handbook.md')
    const head = shaped.content.slice(0, shaped.content.indexOf('…['))
    expect(doc.content.startsWith(head)).toBe(true)
    expect(head.length).toBeGreaterThan(7_000)
    expect(shaped.content.endsWith(`…[+${doc.content.length - head.length} chars]`)).toBe(true)
    expect(hint).toBe(shapedResultHint(JSON.stringify(doc).length, BUDGET))
  })

  it('a list of long posts: texts clipped to the floor first, then the list cut with {"_more": N}', () => {
    const input = posts(30)
    const out = shapeToolResult(input, BUDGET)
    expect(out.length).toBeLessThanOrEqual(BUDGET)
    const shaped = parts(out).json as { posts: Array<Post | { _more: number }>; total: number }
    expect(shaped.total).toBe(30)
    const marker = shaped.posts.at(-1) as { _more: number }
    const kept = shaped.posts.slice(0, -1) as Post[]
    expect(marker).toEqual({ _more: 30 - kept.length })
    expect(kept.length).toBeGreaterThan(5)
    kept.forEach((post, i) => {
      expect(post.id).toBe(`post-${i}`)
      expect(post.media).toEqual([{ id: `m${i}` }])
      expect(post.caption.startsWith(input.posts[i]!.caption.slice(0, STRING_FLOOR))).toBe(true)
      expect(post.caption).toMatch(/…\[\+\d+ chars\]$/)
    })
  })

  it('a long list of small items keeps its first items whole; the largest list is cut first', () => {
    const input = {
      tasks: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, done: false })),
      projects: Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}` })),
    }
    const out = shapeToolResult(input, BUDGET)
    expect(out.length).toBeLessThanOrEqual(BUDGET)
    const shaped = parts(out).json as { tasks: unknown[]; projects: unknown[] }
    expect(shaped.projects).toEqual(input.projects)
    const kept = shaped.tasks.length - 1
    expect(shaped.tasks.slice(0, kept)).toEqual(input.tasks.slice(0, kept))
    expect(shaped.tasks.at(-1)).toEqual({ _more: 300 - kept })
  })

  it('sibling lists shrink together: the largest is cut only down to the next-largest', () => {
    const row = (prefix: string, i: number) => ({ id: `${prefix}${i}`, note: 'n'.repeat(60) })
    const input = {
      a: Array.from({ length: 120 }, (_, i) => row('a', i)),
      b: Array.from({ length: 100 }, (_, i) => row('b', i)),
    }
    const shaped = parts(shapeToolResult(input, BUDGET)).json as { a: unknown[]; b: unknown[] }
    expect(shaped.a.length).toBeGreaterThan(10)
    expect(shaped.b.length).toBeGreaterThan(10)
    expect(Math.abs(shaped.a.length - shaped.b.length)).toBeLessThanOrEqual(2)
  })

  it('a top-level string and a top-level list are shaped too (valid JSON)', () => {
    const text = shapeToolResult('z'.repeat(20_000), BUDGET)
    expect(text.length).toBeLessThanOrEqual(BUDGET)
    expect(typeof parts(text).json).toBe('string')
    const list = shapeToolResult(Array.from({ length: 5_000 }, (_, i) => i), BUDGET)
    expect(list.length).toBeLessThanOrEqual(BUDGET)
    const shaped = parts(list).json as unknown[]
    expect(shaped.at(-1)).toEqual({ _more: 5_000 - (shaped.length - 1) })
  })

  it('an object with very many keys ends as {"_cut": head of its JSON}', () => {
    const cells = Object.fromEntries(Array.from({ length: 3_000 }, (_, i) => [`A${i}`, i]))
    const out = shapeToolResult({ cells }, BUDGET)
    expect(out.length).toBeLessThanOrEqual(BUDGET)
    const shaped = parts(out).json as { _cut: string }
    expect(shaped._cut.startsWith('{"cells":{"A0":0,"A1":1')).toBe(true)
    expect(shaped._cut).toMatch(/…\[\+\d+ chars\]$/)
  })

  it('is deterministic: the same result always gives the same text', () => {
    expect(shapeToolResult(posts(30), BUDGET)).toBe(shapeToolResult(posts(30), BUDGET))
  })
})

describe('clipString', () => {
  it('keeps the head, counts the rest, and is never longer than the original', () => {
    expect(clipString('hello', 10)).toBe('hello')
    expect(clipString('a'.repeat(100), 10)).toBe(`${'a'.repeat(10)}…[+90 chars]`)
    expect(clipString('a'.repeat(20), 10)).toBe('a'.repeat(20))
  })

  it('never splits an emoji (surrogate pair) in two', () => {
    const clipped = clipString('🙂'.repeat(50), 11)
    expect(clipped.startsWith('🙂'.repeat(5) + '…')).toBe(true)
    expect(clipped).toBe(`${'🙂'.repeat(5)}…[+90 chars]`)
  })
})
