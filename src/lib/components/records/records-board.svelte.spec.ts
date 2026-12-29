import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import RecordsBoard from './records-board.svelte'
import { ATTRS, byCss, ROWS } from './spec-fixtures'

function setup(extra: Record<string, unknown> = {}) {
  const onOpen = vi.fn()
  const onMove = vi.fn()
  const onReorder = vi.fn()
  const onAdd = vi.fn()
  render(RecordsBoard, {
    label: 'Pipeline',
    attributes: ATTRS,
    rows: ROWS,
    statusAttribute: 'stage',
    cardAttributes: ['value', 'owner', 'close', 'next'],
    sumAttribute: 'value',
    onOpen,
    onMove,
    onReorder,
    onAdd,
    ...extra,
  })
  return { onOpen, onMove, onReorder, onAdd }
}

const column = (stage: string) => byCss(`[data-testid="records-board-column"][data-stage="${stage}"]`)
const card = (id: string) => byCss(`[data-card-id="${id}"]`)

describe('RecordsBoard', () => {
  it('has one column per stage, in order, with its count and the sum of the value', async () => {
    setup()
    await expect.element(page.getByRole('region', { name: 'Pipeline' })).toBeVisible()
    expect(page.getByTestId('records-board-column').all().map((c) => c.element().getAttribute('data-stage'))).toEqual(['lead', 'qualified', 'proposal', 'won', 'lost'])
    await expect.element(column('proposal').getByTestId('records-board-count')).toHaveTextContent('2')
    await expect.element(column('proposal').getByTestId('records-board-sum')).toHaveTextContent('€84K')
    await expect.element(column('qualified').getByTestId('records-board-count')).toHaveTextContent('0')
  })

  it('shows the title and at most four chosen fields on a card', async () => {
    setup({ cardAttributes: ['value', 'owner', 'close', 'stage', 'next'] })
    await expect.element(card('d1')).toHaveTextContent('Kestrel rollout')
    expect(card('d1').getByTestId('records-card-field').all().map((f) => f.element().getAttribute('data-attribute'))).toEqual(['value', 'owner', 'close', 'stage'])
  })

  it('opens a record from its card', async () => {
    const { onOpen } = setup()
    await card('d3').click()
    expect(onOpen).toHaveBeenCalledWith('d3')
  })

  it('moves a card to the next stage with Shift+→ and announces it', async () => {
    const { onMove } = setup()
    card('d4').element().focus()
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(onMove).toHaveBeenCalledWith('d4', 'qualified', null)
    await expect.element(page.getByTestId('records-board-announcement')).toHaveTextContent('Brightwater starter moved to Qualified')
  })

  it('moves a card down within its stage with Shift+↓', async () => {
    const { onReorder, onMove } = setup()
    card('d1').element().focus()
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}')
    // d1 and d3 share Proposal: moving d1 down puts it at the end.
    expect(onReorder).toHaveBeenCalledWith('d1', null)
    expect(onMove).not.toHaveBeenCalled()
  })

  it('moves a card by dragging it onto another stage', async () => {
    const { onMove } = setup()
    await card('d4').dropTo(column('won').getByRole('list'))
    expect(onMove).toHaveBeenCalledOnce()
    expect(onMove.mock.calls[0].slice(0, 2)).toEqual(['d4', 'won'])
  })

  it('asks for a new record in a stage', async () => {
    const { onAdd } = setup()
    await page.getByRole('button', { name: 'Add to Lead' }).click()
    expect(onAdd).toHaveBeenCalledWith('lead')
  })

  it('refuses a group-by attribute that is not a status', () => {
    expect(() => setup({ statusAttribute: 'value' })).toThrow(/not a status/)
  })
})
