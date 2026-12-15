import { describe, expect, it } from 'vitest'
import type { RecordAttribute, RecordRow, ViewState } from './types'
import {
  applyView,
  clauseIsComplete,
  matches,
  moveColumn,
  newClause,
  OPERATORS_BY_TYPE,
  operandKind,
  resizeColumn,
  sortBy,
  toggleColumn,
  viewsDiffer,
  withOperator,
} from './view'

const base = { readonly: false, system: false }
const name: RecordAttribute = { id: 'name', slug: 'name', title: 'Name', type: 'text', config: {}, ...base }
const value: RecordAttribute = { id: 'value', slug: 'value', title: 'Value', type: 'currency', config: { currency: 'EUR' }, ...base }
const close: RecordAttribute = { id: 'close', slug: 'close', title: 'Close', type: 'date', config: {}, ...base }
const won: RecordAttribute = { id: 'won', slug: 'won', title: 'Won', type: 'checkbox', config: {}, ...base }
const stage: RecordAttribute = {
  id: 'stage',
  slug: 'stage',
  title: 'Stage',
  type: 'status',
  config: {
    stages: [
      { id: 'lead', title: 'Lead', color: 'grey' },
      { id: 'proposal', title: 'Proposal', color: 'yellow' },
      { id: 'won', title: 'Won', color: 'green' },
    ],
  },
  ...base,
}
const owner: RecordAttribute = { id: 'owner', slug: 'owner', title: 'Owner', type: 'member', config: {}, ...base }
const attributes = [name, value, close, won, stage, owner]

const row = (id: string, values: RecordRow['values']): RecordRow => ({ id, title: String(values.name ?? id), values })
const rows: RecordRow[] = [
  row('a', { name: 'Acme rollout', value: 48_000, close: '2027-01-20', won: false, stage: 'proposal', owner: [{ id: 'm1', title: 'Mara' }] }),
  row('b', { name: 'Brightwater', value: 4_800, close: '2027-02-14', won: false, stage: 'lead', owner: [{ id: 'm2', title: 'Theo' }] }),
  row('c', { name: 'Halden renewal', value: 18_500, close: '2026-12-05', won: true, stage: 'won', owner: [] }),
  row('d', { name: 'Nordlicht', value: null, close: null, won: false, stage: null, owner: [{ id: 'm1', title: 'Mara' }] }),
]

describe('records view rules', () => {
  it('offers operators per type, the first being the default of a new clause', () => {
    expect(OPERATORS_BY_TYPE.text[0]).toBe('contains')
    expect(OPERATORS_BY_TYPE.currency).toContain('gte')
    expect(OPERATORS_BY_TYPE.checkbox).toEqual(['is_true', 'is_false'])
    expect(newClause(stage)).toEqual({ attribute: 'stage', operator: 'is_any_of', value: [] })
    expect(newClause(value)).toEqual({ attribute: 'value', operator: 'eq', value: null })
  })

  it('knows which operand each operator takes', () => {
    expect(operandKind('text', 'is_empty')).toBe('none')
    expect(operandKind('currency', 'gt')).toBe('number')
    expect(operandKind('date', 'before')).toBe('date')
    expect(operandKind('select', 'is_any_of')).toBe('options')
    expect(operandKind('record', 'is_none_of')).toBe('refs')
  })

  it('keeps the operand when the operator changes within the same kind, and clears it otherwise', () => {
    const c = { attribute: 'name', operator: 'contains' as const, value: 'acme' }
    expect(withOperator(name, c, 'starts_with').value).toBe('acme')
    expect(withOperator(name, c, 'is_empty').value).toBeNull()
  })

  it('counts a clause only once it has an operand where one is needed', () => {
    expect(clauseIsComplete(name, { attribute: 'name', operator: 'contains', value: '' })).toBe(false)
    expect(clauseIsComplete(name, { attribute: 'name', operator: 'is_empty', value: null })).toBe(true)
    expect(clauseIsComplete(value, { attribute: 'value', operator: 'gt', value: 10 })).toBe(true)
    expect(clauseIsComplete(stage, { attribute: 'stage', operator: 'is_any_of', value: [] })).toBe(false)
    // An operator the type does not offer never counts.
    expect(clauseIsComplete(won, { attribute: 'won', operator: 'contains', value: 'x' })).toBe(false)
  })

  it('matches values by type', () => {
    expect(matches(name, 'Acme rollout', { attribute: 'name', operator: 'contains', value: 'ROLL' })).toBe(true)
    expect(matches(value, 48_000, { attribute: 'value', operator: 'gte', value: 48_000 })).toBe(true)
    expect(matches(value, null, { attribute: 'value', operator: 'gt', value: 1 })).toBe(false)
    expect(matches(close, '2026-12-05', { attribute: 'close', operator: 'before', value: '2027-01-01' })).toBe(true)
    expect(matches(won, true, { attribute: 'won', operator: 'is_true', value: null })).toBe(true)
    expect(matches(stage, 'lead', { attribute: 'stage', operator: 'is_none_of', value: ['won'] })).toBe(true)
    expect(matches(owner, [{ id: 'm1', title: 'Mara' }], { attribute: 'owner', operator: 'is_any_of', value: [{ id: 'm1', title: 'Mara' }] })).toBe(true)
    expect(matches(owner, [], { attribute: 'owner', operator: 'is_empty', value: null })).toBe(true)
  })

  it('refuses an operator that does not fit the type, loudly', () => {
    expect(() => matches(value, 1, { attribute: 'value', operator: 'contains', value: 'x' })).toThrow(/does not apply to a currency/)
  })

  it('applies complete filters (AND) and then the sorts, keeping empty values last', () => {
    const view: Pick<ViewState, 'filters' | 'sorts'> = {
      filters: [
        { attribute: 'owner', operator: 'is_any_of', value: [{ id: 'm1', title: 'Mara' }] },
        { attribute: 'name', operator: 'contains', value: '' }, // incomplete: ignored
      ],
      sorts: [{ attribute: 'value', direction: 'desc' }],
    }
    expect(applyView(rows, attributes, view).map((r) => r.id)).toEqual(['a', 'd'])
    const asc = applyView(rows, attributes, { filters: [], sorts: [{ attribute: 'value', direction: 'asc' }] })
    expect(asc.map((r) => r.id)).toEqual(['b', 'c', 'a', 'd'])
    const desc = applyView(rows, attributes, { filters: [], sorts: [{ attribute: 'value', direction: 'desc' }] })
    expect(desc.map((r) => r.id)).toEqual(['a', 'c', 'b', 'd'])
  })

  it('sorts a status by its stage order', () => {
    const byStage = applyView(rows, attributes, { filters: [], sorts: [{ attribute: 'stage', direction: 'asc' }] })
    expect(byStage.map((r) => r.id)).toEqual(['b', 'a', 'c', 'd'])
  })

  it('fails loudly on a view that names an unknown attribute', () => {
    expect(() => applyView(rows, attributes, { filters: [], sorts: [{ attribute: 'nope', direction: 'asc' }] })).toThrow(/attribute nope/)
  })

  it('moves, shows, hides and resizes columns', () => {
    const cols = [{ attribute: 'value' }, { attribute: 'close' }, { attribute: 'stage' }]
    expect(moveColumn(cols, 'stage', 'value').map((c) => c.attribute)).toEqual(['stage', 'value', 'close'])
    expect(moveColumn(cols, 'value', null).map((c) => c.attribute)).toEqual(['close', 'stage', 'value'])
    expect(toggleColumn(cols, 'owner', true).map((c) => c.attribute)).toEqual(['value', 'close', 'stage', 'owner'])
    expect(toggleColumn(cols, 'close', false).map((c) => c.attribute)).toEqual(['value', 'stage'])
    expect(resizeColumn(cols, 'close', 20)[1]).toEqual({ attribute: 'close', width: 80 })
    expect(resizeColumn(cols, 'close', 9999)[1]).toEqual({ attribute: 'close', width: 640 })
  })

  it('makes a sorted column the first sort key', () => {
    expect(sortBy([{ attribute: 'close', direction: 'asc' }, { attribute: 'value', direction: 'asc' }], 'value', 'desc')).toEqual([
      { attribute: 'value', direction: 'desc' },
      { attribute: 'close', direction: 'asc' },
    ])
  })

  it('tells a changed view from its saved version', () => {
    const saved: ViewState = { name: 'All', kind: 'table', filters: [], sorts: [], groupBy: null, columns: [{ attribute: 'value' }], shared: false }
    expect(viewsDiffer(saved, { ...saved })).toBe(false)
    expect(viewsDiffer(saved, { ...saved, sumAttribute: null })).toBe(false)
    expect(viewsDiffer(saved, { ...saved, kind: 'board' })).toBe(true)
  })
})
