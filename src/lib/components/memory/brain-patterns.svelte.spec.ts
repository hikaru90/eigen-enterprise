import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { KeptRead } from '$lib/dashboard/kept-read.svelte'
import type { BrainPatternsView } from '$lib/memory/brain-patterns/view'
import BrainPatterns from './brain-patterns.svelte'

const ok = {
  status: 'ok' as const,
  day: '2026-12-03',
  createdAt: '2026-12-03T08:00:00Z',
  windowDays: 21,
  insight: 'Lately, you keep returning to the studio.',
  patterns: [
    {
      title: 'Studio rebuild',
      distillation: 'Walls, light and the lamp.',
      thoughtIds: ['t1', 't2'],
      graph: {
        nodes: [
          { id: 'e1', label: 'Studio', type: 'place' },
          { id: 'e2', label: 'Lamp', type: 'thing' },
        ],
        edges: [{ sourceId: 'e1', targetId: 'e2', predicate: 'contains' }],
      },
    },
  ],
  thoughtPreviews: [],
}

describe('brain-patterns', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads on mount and shows the insight and each pattern with its graph sketch', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(ok), { status: 200 })))
    render(BrainPatterns)
    await expect.element(page.getByTestId('brain-patterns-insight')).toHaveTextContent('Lately, you keep returning to the studio.')
    await expect.element(page.getByRole('heading', { name: 'Studio rebuild' })).toBeInTheDocument()
    await expect.element(page.getByRole('img', { name: /Studio, Lamp/ })).toBeInTheDocument()
    expect(document.querySelectorAll('[data-testid="brain-pattern-sketch"] line')).toHaveLength(1)
  })

  it('says when nothing was captured in the window', async () => {
    render(BrainPatterns, { props: { initial: { status: 'empty', day: '2026-12-03', windowDays: 21 } } })
    await expect.element(page.getByTestId('brain-patterns-empty')).toHaveTextContent('21 days')
  })

  it('shows a failure with Try again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Brain patterns could not be loaded right now. Try again.' }), { status: 502 })))
    render(BrainPatterns)
    await expect.element(page.getByTestId('brain-patterns-error')).toBeInTheDocument()
  })

  it("with the tab's kept read, coming back shows the patterns at once without reading again", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(ok), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const kept = new KeptRead<BrainPatternsView>('/api/memory/patterns')
    const first = render(BrainPatterns, { props: { kept } })
    await expect.element(page.getByTestId('brain-patterns-insight')).toHaveTextContent('Lately, you keep returning to the studio.')
    first.unmount()
    render(BrainPatterns, { props: { kept } })
    expect(document.querySelector('[data-testid="brain-patterns-loading"]')).toBeNull()
    await expect.element(page.getByTestId('brain-patterns-insight')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stands on a neutral ground, never the blue tint (owner 2026-12-21); flat on the dashboard: no box of its own, patterns on raised item cards', async () => {
    const { unmount } = render(BrainPatterns, { props: { initial: ok } })
    await expect.element(page.getByTestId('brain-patterns-insight')).toBeInTheDocument()
    expect(page.getByTestId('brain-patterns').element().className).not.toMatch(/tint/)
    unmount()
    render(BrainPatterns, { props: { initial: ok, flat: true } })
    const section = page.getByTestId('brain-patterns')
    await expect.element(section).toHaveAttribute('data-flat', '')
    expect(section.element().className).not.toMatch(/tint|\bbg-|\brounded-|\bp-\d/)
    expect(page.getByTestId('brain-pattern').element().className).toMatch(/bg-\(--tiles-raised\)/)
  })
})
