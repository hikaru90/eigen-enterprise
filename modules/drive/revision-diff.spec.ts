import { describe, expect, it } from 'vitest'
import { diffAsText, diffText, DIFF_MAX_LINES, DiffTooLargeError } from './revision-diff'

describe('revision line diff', () => {
  it('marks added and removed lines and keeps the unchanged ones around them', () => {
    const d = diffText('a\nb\nc\n', 'a\nB\nc\nd\n')
    expect(d).toMatchObject({ added: 2, removed: 1 })
    expect(diffAsText(d)).toBe(['  a', '- b', '+ B', '  c', '+ d', '  '].join('\n'))
  })

  it('folds long unchanged runs to the context around a change', () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n')
    const after = before.replace('l10', 'changed')
    const d = diffText(before, after, 2)
    expect(d.parts[0]).toEqual({ op: 'skip', skipped: 8 })
    expect(d.parts.filter((p) => p.op !== 'skip').map((p) => ('text' in p ? p.text : ''))).toEqual(['l8', 'l9', 'l10', 'changed', 'l11', 'l12'])
    expect(d.parts[d.parts.length - 1]).toEqual({ op: 'skip', skipped: 7 })
  })

  it('identical texts have no changes; an empty side is all added or removed', () => {
    expect(diffText('x\ny', 'x\ny')).toMatchObject({ added: 0, removed: 0 })
    expect(diffText('', 'x\ny')).toMatchObject({ added: 2, removed: 0 })
    expect(diffText('x', '')).toMatchObject({ added: 0, removed: 1 })
  })

  it('refuses a middle too large to compare instead of guessing', () => {
    const big = (p: string) => Array.from({ length: DIFF_MAX_LINES + 1 }, (_, i) => `${p}${i}`).join('\n')
    expect(() => diffText(big('a'), big('b'))).toThrow(DiffTooLargeError)
  })
})
