import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { KeptRead } from '$lib/dashboard/kept-read.svelte'
import type { LightningView } from '$lib/memory/lightning'
import LightningCard from './lightning-card.svelte'

const card = (id: string, text: string): LightningView => ({
  state: 'card',
  remaining: 1,
  card: { id, kind: 'sort', text, why: 'Captured in October.', suggestedStep: null, answers: ['done', 'drop', 'keep', 'not_now'], task: { thoughtId: 't', title: 'x' }, project: null },
})

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('lightning-card', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads the card on mount, answers in one tap and shows the next card', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? reply(card('c2', 'Call the landlord.')) : reply(card('c1', 'Change the key battery: still open?')),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(LightningCard)
    await expect.element(page.getByTestId('lightning-text')).toHaveTextContent('Change the key battery: still open?')
    await expect.element(page.getByText('Lightning questions')).toBeInTheDocument()
    await page.getByTestId('lightning-answer-drop').click()
    await expect.element(page.getByTestId('lightning-text')).toHaveTextContent('Call the landlord.')
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ cardId: 'c1', answer: 'drop' })
  })

  it('shrinks to one quiet line when clear or at the daily limit', async () => {
    render(LightningCard, { props: { initial: { state: 'limit' } } })
    await expect.element(page.getByTestId('lightning-quiet')).toHaveTextContent("That's it for today.")
  })

  it('shows the error with Try again, which loads again', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ error: 'Lightning questions could not be loaded right now. Try again.' }, 502))
      .mockResolvedValueOnce(reply({ state: 'clear' }))
    vi.stubGlobal('fetch', fetchMock)
    render(LightningCard)
    await expect.element(page.getByTestId('lightning-error')).toBeInTheDocument()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.element(page.getByTestId('lightning-quiet')).toHaveTextContent('Nothing needs you right now.')
  })

  it("with the tab's kept read, coming back shows the current card at once — the answered one never comes back", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? reply(card('c2', 'Call the landlord.')) : reply(card('c1', 'Change the key battery: still open?')),
    )
    vi.stubGlobal('fetch', fetchMock)
    const kept = new KeptRead<LightningView>('/api/memory/lightning')
    const first = render(LightningCard, { props: { kept } })
    await expect.element(page.getByTestId('lightning-text')).toHaveTextContent('Change the key battery: still open?')
    await page.getByTestId('lightning-answer-done').click()
    await expect.element(page.getByTestId('lightning-text')).toHaveTextContent('Call the landlord.')
    first.unmount()
    const reads = fetchMock.mock.calls.length
    render(LightningCard, { props: { kept } })
    // In the first paint, no "Writing…" line in between, and nothing read again while it is current.
    expect(document.querySelector('[data-testid="lightning-loading"]')).toBeNull()
    await expect.element(page.getByTestId('lightning-text')).toHaveTextContent('Call the landlord.')
    expect(fetchMock.mock.calls.length).toBe(reads)
  })

  it('flat (the dashboard, owner 2026-12-21): no box of its own and no rounded frame round the line — the yellow mark carries the AI accent', async () => {
    render(LightningCard, { props: { initial: card('c1', 'Change the key battery: still open?'), flat: true } })
    const section = page.getByTestId('lightning-card')
    await expect.element(section).toHaveAttribute('data-flat', '')
    const cls = section.element().className
    expect(cls).not.toMatch(/\bai-edge\b|\brounded-|\bp-\d/)
    expect(page.getByTestId('lightning-mark').element().className).toMatch(/\bmark-yellow\b.*\bai-glow\b/)
    await expect.element(page.getByTestId('lightning-answer-done')).toBeInTheDocument()
  })

  it('flat and quiet: the mark and the line, no pill round it', async () => {
    render(LightningCard, { props: { initial: { state: 'clear' }, flat: true } })
    const quiet = page.getByTestId('lightning-quiet')
    await expect.element(quiet).toHaveTextContent('Nothing needs you right now.')
    expect(quiet.element().className).not.toMatch(/\bai-edge\b|\brounded-/)
  })

  it('flat: answering the last question keeps its room, so nothing below moves (wish d9ff6153)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ state: 'limit' })))
    render(LightningCard, { props: { flat: true, initial: card('c1', 'Still open?') } })
    const room = page.getByTestId('lightning-card').element().className
    expect(room).toMatch(/\bmin-h-/)
    await page.getByTestId('lightning-answer-done').click()
    await expect.element(page.getByTestId('lightning-quiet')).toHaveTextContent("That's it for today.")
    expect(page.getByTestId('lightning-card').element().className).toBe(room)
  })

  it('elsewhere (brain page, Projects) it keeps its AI-edge card', async () => {
    render(LightningCard, { props: { initial: card('c1', 'Change the key battery: still open?') } })
    expect(page.getByTestId('lightning-card').element().className).toMatch(/\bai-edge\b/)
  })
})
