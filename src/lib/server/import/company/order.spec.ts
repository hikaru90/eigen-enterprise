import { describe, expect, it } from 'vitest'
import { loadOrder, LoadOrderError, type ForeignKey } from './order'

const fk = (table: string, refTable: string, nullable = false, columns = [`${refTable}_id`]): ForeignKey => ({
  name: `${table}_${columns.join('_')}_fk`,
  table,
  columns,
  refTable,
  refColumns: ['id'],
  nullable,
})

describe('loadOrder', () => {
  it('writes parents before the rows that point at them', () => {
    const { order, deferred } = loadOrder(['messages', 'message_conversations', 'message_reactions'], [
      fk('messages', 'message_conversations'),
      fk('message_reactions', 'messages'),
    ])
    expect(order).toEqual(['message_conversations', 'messages', 'message_reactions'])
    expect(deferred).toEqual([])
  })

  it('ignores keys to tables it does not write (they are the install’s own)', () => {
    expect(loadOrder(['contacts'], [fk('contacts', 'user')]).order).toEqual(['contacts'])
  })

  it('breaks a table pointing at itself at its nullable key (a folder’s parent)', () => {
    const parent = fk('drive_folder', 'drive_folder', true, ['parent_id'])
    const { order, deferred } = loadOrder(['drive_file', 'drive_folder'], [parent, fk('drive_file', 'drive_folder', true, ['folder_id'])])
    expect(order).toEqual(['drive_folder', 'drive_file'])
    expect(deferred).toEqual([parent])
  })

  it('breaks a two-table cycle at the nullable side only', () => {
    const next = fk('canonical_entity', 'thought', true, ['next_action_thought_id'])
    const owner = fk('thought_entity', 'canonical_entity')
    const back = fk('thought', 'canonical_entity', false, ['entity_id'])
    const { order, deferred } = loadOrder(['thought', 'canonical_entity', 'thought_entity'], [next, back, owner])
    expect(deferred).toEqual([next])
    expect(order).toEqual(['canonical_entity', 'thought', 'thought_entity'])
  })

  it('fails loud on a cycle of keys that can’t be empty', () => {
    expect(() => loadOrder(['a', 'b'], [fk('a', 'b'), fk('b', 'a')])).toThrow(LoadOrderError)
  })
})
