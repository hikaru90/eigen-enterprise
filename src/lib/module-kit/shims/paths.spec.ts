import { describe, expect, it } from 'vitest'
import { resolve } from './paths'

describe('module island resolve (like SvelteKit resolve)', () => {
  it('drops route-group segments: a seat profile link from Messages opens the profile (fa5b939b)', () => {
    expect(resolve('/(nucleus)/settings/org/[id]', { id: '2e59c07d91534743989d9d942412e30f' })).toBe(
      '/settings/org/2e59c07d91534743989d9d942412e30f',
    )
    expect(resolve('/(nucleus)')).toBe('/')
  })
  it('fills params, keeps plain paths and throws on a missing required param', () => {
    expect(resolve('/messages')).toBe('/messages')
    expect(resolve('/docs/[...path]', { path: 'a/b' })).toBe('/docs/a/b')
    expect(() => resolve('/settings/org/[id]', {})).toThrow(/missing the param "id"/)
  })
})
