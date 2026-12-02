import type { DriveFileOption } from './composer'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import DriveFilePicker from './drive-file-picker.svelte'

const sample: DriveFileOption[] = [
  { id: 'f1', name: 'Plan.pdf', mime: 'application/pdf', pathLabel: 'My Drive', href: '/drive/file/f1' },
  { id: 'f2', name: 'Budget.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pathLabel: 'Shared with me', href: '/drive/file/f2' },
]

describe('drive-file-picker.svelte (share a Drive file as a link, 80e2808a)', () => {
  it('lists the files with where they are, and picks one by click', async () => {
    const onpick = vi.fn()
    render(DriveFilePicker, { onpick, onclose: vi.fn(), load: async () => sample })
    await expect.element(page.getByRole('searchbox', { name: 'Search Drive files' })).toHaveFocus()
    const options = page.getByTestId('drive-file-option')
    await expect.element(options.nth(1)).toHaveTextContent('Budget.xlsx')
    await expect.element(options.nth(1)).toHaveTextContent('Shared with me')
    await options.nth(1).click()
    expect(onpick).toHaveBeenCalledWith(sample[1])
  })

  it('searches, picks with the keyboard, and closes on Escape', async () => {
    const onpick = vi.fn()
    const onclose = vi.fn()
    const load = vi.fn(async (q: string) => (q ? sample.filter((f) => f.name.toLowerCase().includes(q)) : sample))
    render(DriveFilePicker, { onpick, onclose, load })
    await expect.element(page.getByTestId('drive-file-option').first()).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search Drive files' }).fill('budget')
    await expect.poll(() => page.getByTestId('drive-file-option').elements().length).toBe(1)
    await userEvent.keyboard('{Enter}')
    expect(onpick).toHaveBeenCalledWith(sample[1])
    await userEvent.keyboard('{Escape}')
    expect(onclose).toHaveBeenCalled()
  })
})
