import { createRawSnippet } from 'svelte'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import NativeSelect from './native-select.svelte'

const options = createRawSnippet(() => ({
  render: () =>
    `<optgroup label="Where"><option value="a">Alpha</option><option value="b">Beta</option><option value="c" disabled>Gamma</option><option value="d">Delta</option></optgroup>`,
}))

function mount(props: Record<string, unknown> = {}) {
  const onchange = vi.fn()
  const oninput = vi.fn()
  render(NativeSelect, { name: 'shows', value: 'b', 'aria-label': 'Shows', onchange, oninput, children: options, ...props } as never)
  const field = page.getByRole('combobox', { name: 'Shows' })
  const press = () => (document.querySelector('[data-slot=native-select-open]') as HTMLButtonElement).click()
  return { onchange, oninput, field, press, node: () => field.element() as HTMLSelectElement }
}

describe('NativeSelect', () => {
  it('is a real <select> of a form: name, value, change', async () => {
    const { field, node, onchange } = mount()
    await expect.element(field).toHaveValue('b')
    await field.selectOptions('a')
    expect(onchange).toHaveBeenCalledOnce()
    expect(node().name).toBe('shows')
  })

  it('opens the app’s own menu; a choice goes to the select, which fires input and change once', async () => {
    const { field, press, onchange, oninput } = mount()
    press()
    await expect.element(page.getByRole('listbox', { name: 'Shows' })).toBeVisible()
    await expect.element(page.getByText('Where')).toBeVisible()
    await expect.element(page.getByRole('listbox').getByRole('option', { name: 'Beta' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('listbox').getByRole('option', { name: 'Alpha' }).click()
    await expect.element(field).toHaveValue('a')
    expect(onchange).toHaveBeenCalledOnce()
    expect(oninput).toHaveBeenCalledOnce()
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument()
  })

  it('works from the keyboard: opens, skips a disabled option, finds by letter, gives the focus back', async () => {
    const { field, node } = mount()
    node().focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('listbox')).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect.element(field).toHaveValue('d')
    await expect.element(field).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect.element(page.getByRole('listbox')).toHaveFocus()
    await userEvent.keyboard('al{Enter}')
    await expect.element(field).toHaveValue('a')
  })

  it('does not take a disabled option, and choosing the same one again is no change', async () => {
    const { field, press, onchange } = mount()
    press()
    const list = page.getByRole('listbox')
    await expect.element(list).toBeVisible()
    ;(list.getByRole('option', { name: 'Gamma' }).element() as HTMLElement).click()
    await expect.element(field).toHaveValue('b')
    await list.getByRole('option', { name: 'Beta' }).click()
    await expect.element(list).not.toBeInTheDocument()
    expect(onchange).not.toHaveBeenCalled()
  })

  it('opening it never scrolls the page', async () => {
    const { press } = mount()
    const spacer = document.createElement('div')
    spacer.style.height = '3000px'
    document.body.append(spacer)
    document.body.prepend(spacer.cloneNode())
    document.querySelector('[data-slot=native-select]')!.scrollIntoView({ block: 'center' })
    const at = window.scrollY
    expect(at).toBeGreaterThan(1000)
    press()
    await expect.element(page.getByRole('listbox')).toHaveFocus()
    expect(window.scrollY).toBe(at)
    for (const el of document.querySelectorAll<HTMLElement>('body > div')) if (el.style.height === '3000px') el.remove()
  })

  it('a disabled select opens nothing', () => {
    const { press } = mount({ disabled: true })
    press()
    expect(document.querySelector('[role=listbox]')).toBeNull()
  })
})
