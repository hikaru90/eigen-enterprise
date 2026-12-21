import { describe, expect, it } from 'vitest'
import { oneOf, restoredSearch, sortStateOf } from './remembered-view'

describe('restoredSearch', () => {
  const names = ['view', 'who'] as const

  it('brings the remembered settings back on a bare visit, keeping other params', () => {
    const out = restoredSearch(new URLSearchParams('event=e1'), names, JSON.stringify({ view: 'list', who: 'u1' }))
    expect(new URLSearchParams(out!.slice(1))).toEqual(new URLSearchParams('event=e1&view=list&who=u1'))
  })

  it('leaves a link that names one of the settings alone', () => {
    expect(restoredSearch(new URLSearchParams('who=u2'), names, JSON.stringify({ view: 'list' }))).toBeNull()
  })

  it('changes nothing without a remembered value or with an unreadable one', () => {
    expect(restoredSearch(new URLSearchParams(), names, null)).toBeNull()
    expect(restoredSearch(new URLSearchParams(), names, '{not json')).toBeNull()
    expect(restoredSearch(new URLSearchParams(), names, JSON.stringify({ other: 'x' }))).toBeNull()
  })
})

describe('parsers', () => {
  it('oneOf accepts only the closed set', () => {
    const parse = oneOf(['a', 'b'] as const)
    expect(parse('a')).toBe('a')
    expect(parse('c')).toBeUndefined()
    expect(parse(1)).toBeUndefined()
  })

  it('sortStateOf accepts known columns and the cleared sort', () => {
    const parse = sortStateOf(['name', 'size'] as const)
    expect(parse({ key: 'name', dir: 'desc' })).toEqual({ key: 'name', dir: 'desc' })
    expect(parse(null)).toBeNull()
    expect(parse({ key: 'gone', dir: 'asc' })).toBeUndefined()
    expect(parse({ key: 'name', dir: 'up' })).toBeUndefined()
  })
})
