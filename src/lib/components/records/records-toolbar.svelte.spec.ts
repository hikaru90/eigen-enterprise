import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import RecordsToolbar from './records-toolbar.svelte'
import { ATTRS, VIEWS } from './spec-fixtures'
import type { ViewState } from './types'

function setup(view: ViewState = structuredClone(VIEWS[0]), extra: Record<string, unknown> = {}) {
  const onViewChange = vi.fn()
  const onSelectView = vi.fn()
  const onSaveView = vi.fn()
  const onSaveAsNew = vi.fn()
  const r = render(RecordsToolbar, {
    attributes: ATTRS,
    views: VIEWS,
    activeViewId: 'v-all',
    view,
    count: 4,
    onViewChange,
    onSelectView,
    onSaveView,
    onSaveAsNew,
    ...extra,
  })
  return { onViewChange, onSelectView, onSaveView, onSaveAsNew, r }
}

const lastView = (fn: ReturnType<typeof vi.fn>): ViewState => fn.mock.calls.at(-1)![0]

describe('RecordsToolbar', () => {
  it('lists the saved views as tabs and switches between them', async () => {
    const { onSelectView } = setup()
    await expect.element(page.getByRole('tab', { name: /All deals/ })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: /Pipeline/ }).click()
    expect(onSelectView).toHaveBeenCalledWith('v-pipeline')
    await expect.element(page.getByTestId('records-count')).toHaveTextContent('4 records')
  })

  it('switches to the board, grouping by the first status attribute', async () => {
    const { onViewChange } = setup()
    await page.getByTestId('records-kind-board').click()
    expect(lastView(onViewChange)).toMatchObject({ kind: 'board', groupBy: 'stage' })
  })

  it('builds a filter: add an attribute, pick the operator, type the operand', async () => {
    const { onViewChange, r } = setup()
    await page.getByTestId('records-filter-button').click()
    await page.getByTestId('records-filter-search').fill('Next')
    await userEvent.keyboard('{Enter}')
    let view = lastView(onViewChange)
    expect(view.filters).toEqual([{ attribute: 'next', operator: 'contains', value: '' }])
    await r.rerender({ view })
    await page.getByTestId('records-filter-operator').selectOptions('starts_with')
    view = lastView(onViewChange)
    expect(view.filters[0].operator).toBe('starts_with')
    await r.rerender({ view })
    await page.getByTestId('records-filter-value').fill('Send')
    expect(lastView(onViewChange).filters).toEqual([{ attribute: 'next', operator: 'starts_with', value: 'Send' }])
  })

  it('offers the operators of the attribute type and option chips for a status', async () => {
    const view = { ...structuredClone(VIEWS[0]), filters: [{ attribute: 'stage', operator: 'is_any_of' as const, value: [] }] }
    const { onViewChange } = setup(view)
    await page.getByTestId('records-filter-button').click()
    const ops = page.getByTestId('records-filter-operator').element() as HTMLSelectElement
    expect([...ops.options].map((o) => o.value)).toEqual(['is_any_of', 'is_none_of', 'is_empty', 'is_not_empty'])
    await page.getByRole('button', { name: 'Won' }).click()
    expect(lastView(onViewChange).filters[0].value).toEqual(['won'])
  })

  it('opens the filter with "/" from anywhere outside a text field', async () => {
    setup()
    await userEvent.keyboard('/')
    await expect.element(page.getByTestId('records-filter-popover')).toBeVisible()
    await expect.element(page.getByTestId('records-filter-search')).toHaveFocus()
  })

  it('adds a sort and flips its direction', async () => {
    const { onViewChange, r } = setup()
    await page.getByTestId('records-sort-button').click()
    await page.getByTestId('records-sort-add').click()
    const view = lastView(onViewChange)
    expect(view.sorts).toEqual([{ attribute: 'name', direction: 'asc' }])
    await r.rerender({ view })
    await page.getByTestId('records-sort-direction').selectOptions('desc')
    expect(lastView(onViewChange).sorts).toEqual([{ attribute: 'name', direction: 'desc' }])
  })

  it('shows and hides fields', async () => {
    const { onViewChange } = setup()
    await page.getByTestId('records-fields-button').click()
    await page.getByTestId('records-field-toggle').and(page.locator('[data-attribute="value"]')).click()
    expect(lastView(onViewChange).columns.map((c) => c.attribute)).not.toContain('value')
  })

  it('offers Save view and Save as new once the view differs from the saved one', async () => {
    const changed = { ...structuredClone(VIEWS[0]), sorts: [{ attribute: 'value', direction: 'desc' as const }] }
    const { onSaveView, onSaveAsNew } = setup(changed)
    await page.getByTestId('records-save-view').click()
    expect(onSaveView).toHaveBeenCalledWith(changed)
    await page.getByTestId('records-save-as-new').click()
    await page.getByTestId('records-new-view-name').fill('Big deals')
    await page.getByTestId('records-new-view-shared').click()
    await page.getByTestId('records-new-view-save').click()
    expect(onSaveAsNew).toHaveBeenCalledWith({ ...changed, name: 'Big deals', shared: false })
  })

  it('offers no save while the view is as saved', async () => {
    setup()
    await expect.element(page.getByTestId('records-save')).not.toBeInTheDocument()
  })

  it('shows the board settings: group by and the sum', async () => {
    const { onViewChange } = setup(structuredClone(VIEWS[1]), { activeViewId: 'v-pipeline' })
    await page.getByTestId('records-fields-button').click()
    await expect.element(page.getByTestId('records-group-by')).toHaveValue('stage')
    await page.getByTestId('records-sum').selectOptions('')
    expect(lastView(onViewChange).sumAttribute).toBeNull()
  })
})
