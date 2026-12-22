import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import { page as appPage } from '$app/state'
import { Input } from '$lib/components/ui/input'
import Host from './date-field.test-harness.svelte'

const press = () => (document.querySelector('[data-slot=date-field-open]') as HTMLButtonElement).click()
const day = (iso: string) => document.querySelector(`[data-bits-day][data-value="${iso}"]:not([data-outside-month])`) as HTMLElement
const field = () => document.querySelector('[data-slot=input]') as HTMLInputElement
const calendar = page.getByTestId('due-calendar')

function mount(props: Record<string, unknown> = {}) {
  const calls = { onchange: vi.fn(), oninput: vi.fn(), onpick: vi.fn() }
  render(Input, { id: 'due', name: 'due', type: 'date', value: '2026-12-22', ...calls, ...props } as never)
  return calls
}

describe('the date field', () => {
  beforeEach(() => {
    appPage.data = { shell: {} }
  })
  afterEach(() => {
    appPage.data = {}
    vi.unstubAllGlobals()
  })

  it('opens the calendar on its date; a day goes into the form control and closes it', async () => {
    const calls = mount()
    press()
    await expect.element(calendar).toBeVisible()
    expect(day('2026-12-22').hasAttribute('data-selected')).toBe(true)
    day('2026-12-24').click()
    await expect.element(calendar).not.toBeInTheDocument()
    expect(field().value).toBe('2026-12-24')
    expect(field().name).toBe('due')
    for (const call of Object.values(calls)) expect(call).toHaveBeenCalledOnce()
  })

  it('keeps to min and max', async () => {
    mount({ min: '2026-12-10', max: '2026-12-23' })
    press()
    await expect.element(calendar).toBeVisible()
    expect(day('2026-12-09').hasAttribute('data-disabled')).toBe(true)
    expect(day('2026-12-24').hasAttribute('data-disabled')).toBe(true)
    expect(day('2026-12-23').hasAttribute('data-disabled')).toBe(false)
  })

  it('clears, but not a required date', async () => {
    mount()
    press()
    await calendar.getByRole('button', { name: 'Clear' }).click()
    expect(field().value).toBe('')
  })

  it('offers no Clear on a required date', async () => {
    mount({ required: true })
    press()
    await expect.element(calendar.getByRole('button', { name: 'Today' })).toBeVisible()
    expect(calendar.getByRole('button', { name: 'Clear' }).elements()).toHaveLength(0)
  })

  it('opens from the keyboard and gives the focus back', async () => {
    mount()
    field().focus()
    await userEvent.keyboard(' ')
    await expect.element(calendar).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(calendar).not.toBeInTheDocument()
    expect(document.activeElement).toBe(field())
  })

  it('a year still being typed breaks nothing', async () => {
    mount({ value: '' })
    field().value = '20266-01-01'
    field().dispatchEvent(new Event('input', { bubbles: true }))
    press()
    await expect.element(calendar).toBeVisible()
  })

  describe('described in plain language', () => {
    const answer = (status: number, body: unknown) => {
      const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }))
      vi.stubGlobal('fetch', fetchMock)
      return fetchMock
    }
    const say = async (words: string) => {
      press()
      await page.getByTestId('due-words').fill(words)
      await userEvent.keyboard('{Enter}')
    }

    it('puts the date in and closes', async () => {
      const fetchMock = answer(200, { day: '2027-01-08', time: null })
      const calls = mount()
      await say('next year, second Friday')
      await expect.element(calendar).not.toBeInTheDocument()
      expect(field().value).toBe('2027-01-08')
      expect(calls.onchange).toHaveBeenCalledOnce()
      expect(fetchMock.mock.calls[0]![0]).toBe('/api/dates/parse')
      expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual({
        text: 'next year, second Friday',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        withTime: false,
      })
    })

    it('wears the assistant’s yellow edge', async () => {
      mount()
      press()
      await expect.element(page.getByTestId('due-words')).toBeVisible()
      expect(page.getByTestId('due-words').element().closest('.ai-edge')).not.toBeNull()
    })

    it('says when the words name no date', async () => {
      answer(200, { day: null, time: null })
      mount()
      await say('blue')
      await expect.element(page.getByRole('status')).toHaveTextContent('No date found')
      expect(field().value).toBe('2026-12-22')
    })

    it('says when the date is outside what the field allows', async () => {
      answer(200, { day: '2027-01-08', time: null })
      mount({ max: '2026-12-31' })
      await say('8 January')
      await expect.element(page.getByTestId('due-words-error')).toHaveTextContent('can’t be chosen here')
      expect(field().value).toBe('2026-12-22')
    })

    it('shows a failure and stays open', async () => {
      answer(502, { error: 'The date could not be read right now.' })
      mount()
      await say('tomorrow')
      await expect.element(page.getByTestId('due-words-error')).toHaveTextContent('could not be read')
      await expect.element(calendar).toBeVisible()
    })

    it('is not offered on a guest page', async () => {
      appPage.data = {}
      mount()
      press()
      await expect.element(calendar).toBeVisible()
      expect(document.querySelector('.ai-edge')).toBeNull()
    })
  })

  it('is never taller than the room it has: a long message scrolls inside', async () => {
    mount()
    press()
    await expect.element(calendar).toBeVisible()
    expect(calendar.element().className).toContain('max-h-(--bits-popover-content-available-height)')
    expect(calendar.element().className).toContain('overflow-y-auto')
  })

  it('with a time: the day keeps the time, the time keeps the day, Done closes', async () => {
    const calls = mount({ type: 'datetime-local', value: '2026-12-22T15:30' })
    press()
    await expect.element(calendar).toBeVisible()
    day('2026-12-24').click()
    expect(field().value).toBe('2026-12-24T15:30')
    await expect.element(calendar.getByLabelText('Time')).toBeEnabled()
    await calendar.getByLabelText('Time').fill('08:15')
    expect(field().value).toBe('2026-12-24T08:15')
    expect(calls.onpick).not.toHaveBeenCalled()
    await calendar.getByRole('button', { name: 'Done' }).click()
    expect(calls.onpick).toHaveBeenCalledOnce()
  })

  it('inside a dialog: calendar, its month menu and a drop-down all work and leave the dialog open', async () => {
    const onday = vi.fn()
    const onpick = vi.fn()
    const onshow = vi.fn()
    render(Host, { onday, onpick, onshow })
    await expect.element(page.getByRole('dialog', { name: 'Host' })).toBeVisible()
    press()
    await expect.poll(() => day('2026-12-24')).not.toBeNull()
    // The month menu opens over the calendar, which stays.
    const month = [...document.querySelectorAll<HTMLButtonElement>('[data-slot=popover-content] [data-slot=native-select-open], [data-testid$=-calendar] [data-slot=native-select-open]')][0]!
    month.click()
    await page.getByRole('listbox').getByRole('option', { name: 'Nov' }).click()
    await expect.poll(() => day('2026-11-24')).not.toBeNull()
    await userEvent.click(day('2026-11-24'))
    expect(onday).toHaveBeenLastCalledWith('2026-11-24')
    await expect.poll(() => document.querySelector('[data-testid$=-calendar]')).toBeNull()
    ;(document.querySelector('[role=dialog] [data-slot=native-select-open]') as HTMLButtonElement).click()
    await page.getByRole('listbox').getByRole('option', { name: 'Beta' }).click()
    expect(onpick).toHaveBeenLastCalledWith('b')
    expect(onshow).not.toHaveBeenCalled()
    await expect.element(page.getByRole('dialog', { name: 'Host' })).toBeVisible()
  })
})
