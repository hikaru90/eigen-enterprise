import { describe, expect, it } from 'vitest'
import { accessKeysFor, brainReaderKeys } from './access'

describe('company graph access keys', () => {
  it('a reader holds their own key and everyone’s', () => {
    expect(brainReaderKeys({ userId: 'u1' })).toEqual(['u:u1', '*'])
    expect(() => brainReaderKeys({ userId: ' ' })).toThrow()
  })

  it('an item’s keys follow its audience', () => {
    expect(accessKeysFor({ audience: { kind: 'company' }, ownerUserId: 'a' })).toEqual(['*'])
    expect(accessKeysFor({ audience: { kind: 'company' }, ownerUserId: null })).toEqual(['*'])
    expect(accessKeysFor({ audience: { kind: 'owner' }, ownerUserId: 'a' })).toEqual(['u:a'])
    expect(accessKeysFor({ audience: { kind: 'members', userIds: ['b', 'c', 'b'] }, ownerUserId: 'a' })).toEqual(['u:a', 'u:b', 'u:c'])
    expect(accessKeysFor({ audience: { kind: 'members', userIds: ['b'] }, ownerUserId: null })).toEqual(['u:b'])
    expect(() => accessKeysFor({ audience: { kind: 'owner' }, ownerUserId: null })).toThrow()
  })
})
