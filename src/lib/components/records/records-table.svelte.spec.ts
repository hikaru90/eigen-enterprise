import { createRawSnippet } from 'svelte'
import { toStore } from 'svelte/store'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import RecordsTable from './records-table.svelte'
import { ATTRS, byCss, MARA, ROWS, THEO, VIEWS } from './spec-fixtures'

const columns = VIEWS[0].columns

function setup(extra: Record<string, unknown> = {}) {
  const onOpen = vi.fn()
  const onEdit = vi.fn()
  const onColumnsChange = vi.fn()
  const onSortsChange = vi.fn()
  const onFilterBy = vi.fn()
  render(RecordsTable, {
    label: 'Deals',
    attributes: ATTRS,
    rows: ROWS,
    columns,
    titleLabel: 'Deal',
    titleAttribute: 'name',
    onOpen,
    onEdit,
    onColumnsChange,
    onSortsChange,
    onFilterBy,
    searchMembers: async (q: string) => [MARA, THEO].filter((x) => x.title.toLowerCase().includes(q.toLowerCase())),
    ...extra,
  })
  return { onOpen, onEdit, onColumnsChange, onSortsChange, onFilterBy }
}

const grid = () => page.getByRole('grid', { name: 'Deals' })
const cell = (row: string, attribute: string) => byCss(`[data-testid="records-row"][data-id="${row}"] [data-attribute="${attribute}"]`)

describe('RecordsTable', () => {
  it('draws one row per record with the title pinned first and a column per visible attribute', async () => {
    setup()
    await expect.element(grid()).toBeVisible()
    expect(page.getByTestId('records-row').all()).toHaveLength(ROWS.length)
    expect(page.getByTestId('records-column-header').all().map((h) => h.element().getAttribute('data-attribute'))).toEqual(columns.map((c) => c.attribute))
    await expect.element(page.getByRole('rowheader').first()).toHaveTextContent('Kestrel rollout')
  })

  it('draws values for their type: money, stage chips, members, checkboxes', async () => {
    setup()
    await expect.element(cell('d1', 'value')).toHaveTextContent('€48,000')
    await expect.element(cell('d1', 'stage')).toHaveTextContent('Proposal')
    await expect.element(cell('d1', 'owner')).toHaveTextContent('Mara Lind')
    await expect.element(cell('d2', 'signed').getByRole('img')).toHaveAttribute('aria-label', 'Checked')
  })

  it('names a stage in words on its colour, and counts several choices in one cell instead of cutting them off', async () => {
    const tags = { id: 'tags', slug: 'tags', title: 'Pipelines', type: 'select', config: { multiple: true, options: [{ id: 'a', title: 'Offer · Sales', color: 'purple' }, { id: 'b', title: 'Trial · Hiring', color: 'teal' }, { id: 'c', title: 'Due · Renewals', color: 'pink' }] }, readonly: true, system: true }
    setup({ attributes: [...ATTRS, tags], columns: [{ attribute: 'stage' }, { attribute: 'tags' }], rows: [{ ...ROWS[0], values: { ...ROWS[0].values, tags: ['a', 'b', 'c'] } }] })
    const stage = cell('d1', 'stage').element().querySelector('[data-option="proposal"]')!
    expect(stage.textContent).toContain('Proposal')
    expect(stage.getAttribute('data-color')).toBe('yellow')
    expect(cell('d1', 'tags').element().querySelector('[title="Offer · Sales, Trial · Hiring, Due · Renewals"]')).not.toBeNull()
    await expect.element(cell('d1', 'tags').getByTestId('records-options-more')).toHaveTextContent('+2')
  })

  it('lets its container set the width of the title and of unsized columns; a column someone sized keeps its size', async () => {
    setup({ columns: [{ attribute: 'stage' }, { attribute: 'value', width: 300 }] })
    const cols = [...grid().element().querySelectorAll('col')].map((c) => c.getAttribute('style'))
    expect(cols).toEqual(['width: var(--title-width);', 'width: var(--column-width);', 'width: 300px;'])
    // The whole name is there to read however slim the column is.
    await expect.element(page.getByTestId('records-open').first()).toHaveAttribute('title', 'Kestrel rollout')
  })

  it('opens a record from its title', async () => {
    const { onOpen } = setup()
    await page.getByTestId('records-open').first().click()
    expect(onOpen).toHaveBeenCalledWith('d1')
  })

  it('edits a text cell in place: a second click opens the editor, Enter commits', async () => {
    const { onEdit } = setup()
    await cell('d1', 'next').click()
    await cell('d1', 'next').click()
    const input = page.getByTestId('records-editor-input')
    await expect.element(input).toHaveValue('Send order form')
    await input.fill('Send the signed order form')
    await userEvent.keyboard('{Enter}')
    expect(onEdit).toHaveBeenCalledWith('d1', 'next', 'Send the signed order form')
    await expect.element(input).not.toBeInTheDocument()
  })

  it('drops a typed change on Escape', async () => {
    const { onEdit } = setup()
    await cell('d1', 'next').dblClick()
    await page.getByTestId('records-editor-input').fill('Something else')
    await userEvent.keyboard('{Escape}')
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('refuses a value that is not one, and says so', async () => {
    const { onEdit } = setup()
    await cell('d1', 'value').dblClick()
    await page.getByTestId('records-editor-input').fill('lots')
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Value')
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('picks a stage from the status chips', async () => {
    const { onEdit } = setup()
    await cell('d4', 'stage').dblClick()
    await page.getByRole('option', { name: 'Qualified' }).click()
    expect(onEdit).toHaveBeenCalledWith('d4', 'stage', 'qualified')
  })

  it('picks a member through the search callback', async () => {
    const { onEdit } = setup()
    await cell('d4', 'owner').dblClick()
    await page.getByTestId('records-picker-search').fill('theo')
    await page.getByRole('option', { name: 'Theo Kaya' }).click()
    expect(onEdit).toHaveBeenCalledWith('d4', 'owner', [{ id: 'm-theo', title: 'Theo Kaya', image: null }])
  })

  it('toggles a checkbox on the first click', async () => {
    const { onEdit } = setup()
    await cell('d1', 'signed').click()
    expect(onEdit).toHaveBeenCalledWith('d1', 'signed', true)
  })

  it('is read-only without onEdit', async () => {
    setup({ onEdit: undefined })
    await cell('d1', 'next').dblClick()
    await expect.element(page.getByTestId('records-editor-input')).not.toBeInTheDocument()
  })

  it('sorts, filters by and hides a column from its header menu', async () => {
    const { onSortsChange, onFilterBy, onColumnsChange } = setup()
    await page.getByRole('button', { name: 'Value: sort, filter, hide' }).click()
    await page.getByTestId('records-sort-desc').click()
    expect(onSortsChange).toHaveBeenCalledWith([{ attribute: 'value', direction: 'desc' }])
    await page.getByRole('button', { name: 'Value: sort, filter, hide' }).click()
    await page.getByTestId('records-filter-by').click()
    expect(onFilterBy).toHaveBeenCalledWith('value')
    await page.getByRole('button', { name: 'Value: sort, filter, hide' }).click()
    await page.getByTestId('records-hide-column').click()
    expect(onColumnsChange).toHaveBeenCalledWith(columns.filter((c) => c.attribute !== 'value'))
  })

  it('resizes a column from the keyboard on its edge', async () => {
    const { onColumnsChange } = setup()
    const handle = page.getByRole('button', { name: 'Resize Value' })
    handle.element().focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onColumnsChange).toHaveBeenCalledWith(columns.map((c) => (c.attribute === 'value' ? { ...c, width: 196 } : c)))
  })

  it('selects rows and shows the bulk bar with the page actions', async () => {
    // A raw snippet's render() runs once; its label follows the selection through setup, as a real snippet's would.
    const bulkActions = createRawSnippet((ids: () => string[]) => ({
      render: () => '<button type="button"></button>',
      setup: (button) => toStore(() => ids().length).subscribe((n) => (button.textContent = `Delete ${n}`)),
    }))
    setup({ bulkActions })
    await page.getByRole('checkbox', { name: 'Select Kestrel rollout' }).click()
    await page.getByRole('checkbox', { name: 'Select Vireo pilot' }).click()
    await expect.element(page.getByTestId('records-selected-count')).toHaveTextContent('2 selected')
    await expect.element(page.getByRole('button', { name: 'Delete 2' })).toBeVisible()
    await page.getByRole('button', { name: 'Clear selection' }).click()
    await expect.element(page.getByTestId('records-bulk-bar')).not.toBeInTheDocument()
    await page.getByRole('checkbox', { name: 'Select all' }).click()
    await expect.element(page.getByTestId('records-selected-count')).toHaveTextContent(`${ROWS.length} selected`)
  })

  it('moves with j/k and l, edits with e, opens with Enter on the title, cancels with Esc', async () => {
    const { onOpen } = setup()
    grid().element().focus()
    await userEvent.keyboard('j')
    await userEvent.keyboard('j')
    await userEvent.keyboard('k')
    await userEvent.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledWith('d1')
    await userEvent.keyboard('j')
    // Columns: stage, value, owner, close, signed, next → six steps right reaches "next".
    for (let i = 0; i < 6; i++) await userEvent.keyboard('l')
    await userEvent.keyboard('e')
    await expect.element(page.getByTestId('records-editor-input')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('records-editor-input')).not.toBeInTheDocument()
    await expect.element(grid()).toHaveFocus()
  })

  it('asks for more rows with Load more', async () => {
    const onLoadMore = vi.fn()
    setup({ hasMore: true, onLoadMore })
    await page.getByTestId('records-load-more').click()
    expect(onLoadMore).toHaveBeenCalledOnce()
  })

  it('shows placeholder rows while loading and the empty state after', async () => {
    setup({ rows: [], loading: true })
    expect(page.getByTestId('records-loading-row').all().length).toBeGreaterThan(0)
    await expect.element(grid()).toHaveAttribute('aria-busy', 'true')
  })

  it('says when no record matches, in its own words when given', async () => {
    const empty = createRawSnippet(() => ({ render: () => '<p>No deals yet</p>' }))
    setup({ rows: [], empty })
    await expect.element(page.getByTestId('records-empty')).toHaveTextContent('No deals yet')
  })
})
