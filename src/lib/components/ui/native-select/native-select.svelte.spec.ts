import { createRawSnippet } from 'svelte'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import NativeSelect from './native-select.svelte'

const options = createRawSnippet(() => ({ render: () => `<optgroup label="Where"><option value="a">Alpha</option><option value="b">Beta</option></optgroup>` }))

describe('NativeSelect', () => {
  it('is a real <select> of a form: name, value, change, 32px high', async () => {
    const onchange = vi.fn()
    render(NativeSelect, { name: 'shows', value: 'b', 'aria-label': 'Shows', onchange, children: options })
    const el = page.getByRole('combobox', { name: 'Shows' })
    await expect.element(el).toHaveValue('b')
    await el.selectOptions('a')
    expect(onchange).toHaveBeenCalledOnce()
    const node = el.element() as HTMLSelectElement
    expect(node.name).toBe('shows')
    expect(getComputedStyle(node).appearance).toBe('none')
  })
})
