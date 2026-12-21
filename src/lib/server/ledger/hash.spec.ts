import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { eventHash, GENESIS, type HashedFields } from './hash'

const event: HashedFields = {
  ledger: 'archive',
  seq: 1,
  at: '2026-12-21T10:00:00.000Z',
  actor: { id: 'u1', kind: 'human', name: 'Ada' },
  kind: 'document.archived',
  subjectId: 'doc-1',
  payload: { sha256: 'ab', size: 3 },
}

describe('eventHash', () => {
  it('genesis is 64 zeros', () => {
    expect(GENESIS).toBe('0'.repeat(64))
  })

  it('is sha256 of prevHash, a newline and the canonical event (a fixed vector)', () => {
    const canonical =
      '{"actor":{"id":"u1","kind":"human","name":"Ada"},"at":"2026-12-21T10:00:00.000Z","kind":"document.archived","ledger":"archive","payload":{"sha256":"ab","size":3},"seq":1,"subjectId":"doc-1"}'
    expect(eventHash(GENESIS, event)).toBe(createHash('sha256').update(`${GENESIS}\n${canonical}`).digest('hex'))
    expect(eventHash(GENESIS, event)).toBe('06e3acb7487bc6b5ce2392e525ad8520e456e120d8a775dcd58ed0b229cb4ccf')
  })

  it('does not depend on key order in the payload', () => {
    expect(eventHash(GENESIS, { ...event, payload: { size: 3, sha256: 'ab' } })).toBe(eventHash(GENESIS, event))
  })

  it.each<[string, Partial<HashedFields>]>([
    ['ledger', { ledger: 'journal' }],
    ['seq', { seq: 2 }],
    ['at', { at: '2026-12-21T10:00:00.001Z' }],
    ['actor id', { actor: { id: 'u2', kind: 'human', name: 'Ada' } }],
    ['actor kind', { actor: { id: 'u1', kind: 'agent', name: 'Ada' } }],
    ['actor name', { actor: { id: 'u1', kind: 'human', name: 'Ben' } }],
    ['kind', { kind: 'document.held' }],
    ['subjectId', { subjectId: null }],
    ['payload', { payload: { sha256: 'ab', size: 4 } }],
  ])('changes when %s changes', (_label, change) => {
    expect(eventHash(GENESIS, { ...event, ...change })).not.toBe(eventHash(GENESIS, event))
  })

  it('changes when the previous hash changes', () => {
    expect(eventHash('f'.repeat(64), event)).not.toBe(eventHash(GENESIS, event))
  })
})
