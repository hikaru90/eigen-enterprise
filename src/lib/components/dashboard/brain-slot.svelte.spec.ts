import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import BrainSlot from './brain-slot.svelte'

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

describe('dashboard brain slot (wish 57d4249f × eigenMesh port)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('renders nothing and fetches nothing when not live', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(BrainSlot)
    await expect.element(page.getByTestId('dashboard-brain-slot')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('live: loads the lightning question and the patterns', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes('lightning') ? reply({ state: 'clear' }) : reply({ status: 'empty', day: '2026-12-03', windowDays: 21 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(BrainSlot, { live: true })
    await expect.element(page.getByTestId('dashboard-brain-slot')).toBeInTheDocument()
    await vi.waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u))
      expect(urls.some((u) => u.includes('/api/memory/lightning'))).toBe(true)
      expect(urls.some((u) => u.includes('/api/memory/patterns'))).toBe(true)
    })
  })
})
