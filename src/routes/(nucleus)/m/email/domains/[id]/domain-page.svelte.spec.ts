import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import DomainPage from './+page.svelte'

/** What reached the server, in order (the form's action and its fields). */
const posts = vi.hoisted(() => [] as Array<{ action: string; fields: Record<string, string> }>)

vi.mock('$app/paths', () => ({ base: '', resolve: (path: string) => path }))
// `enhance` as SvelteKit runs it: the callback sees the form's data and may cancel; else it is posted.
vi.mock('$app/forms', () => ({
  enhance: (form: HTMLFormElement, submit?: (input: unknown) => unknown) => {
    const onsubmit = (e: SubmitEvent) => {
      e.preventDefault()
      const formData = new FormData(form)
      let cancelled = false
      void submit?.({ formElement: form, formData, cancel: () => (cancelled = true) })
      if (cancelled) return
      posts.push({ action: form.getAttribute('action')!, fields: Object.fromEntries([...formData].map(([k, v]) => [k, String(v)])) })
    }
    form.addEventListener('submit', onsubmit)
    return { destroy: () => form.removeEventListener('submit', onsubmit) }
  },
}))

const data = {
  email: { isAdmin: true },
  domain: { id: 'd-1', name: 'acme.test', status: 'verified', sendable: true, tracking: true, adopted: false, records: [] },
  domainError: null,
  receiving: { on: false, currentMx: [], mxError: null, records: [] },
}

afterEach(() => {
  posts.length = 0
  vi.restoreAllMocks()
})

describe('Email › a sender domain: the switches', () => {
  it('saves tracking the moment it is switched', async () => {
    render(DomainPage, { data, form: null } as never)
    const tracking = page.getByTestId('domain-tracking')
    await expect.element(tracking).toBeChecked()
    await tracking.click()
    await vi.waitFor(() => expect(posts).toEqual([{ action: '?/tracking', fields: {} }]))
    await tracking.click()
    await vi.waitFor(() => expect(posts[1]).toEqual({ action: '?/tracking', fields: { tracking: 'on' } }))
  })

  it('asks before receiving is turned on: No leaves it off and posts nothing, Yes posts it', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(DomainPage, { data, form: null } as never)
    const receiving = page.getByTestId('domain-receiving-switch')
    await receiving.click()
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce())
    await expect.element(receiving).not.toBeChecked()
    expect(posts).toEqual([])
    ask.mockReturnValue(true)
    await receiving.click()
    await vi.waitFor(() => expect(posts).toEqual([{ action: '?/receiving', fields: { receiving: 'on' } }]))
  })
})
