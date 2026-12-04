import { compile } from 'tailwindcss'
import preflight from 'tailwindcss/preflight.css?raw'
import theme from 'tailwindcss/theme.css?raw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page as browser } from 'vitest/browser'
import { page as appPage } from '$app/state'
import type { CaptureRecentThoughtSnippet, CaptureSubmitResult } from '$lib/capture/capture-result-types'
import Harness from './brain-page-scroll-harness.svelte'

vi.mock('$lib/analytics/posthog-client', () => ({
  capture: () => {},
  enterPrivateAnalyticsSurface: () => {},
}))

/**
 * Wish f05239eb: "I can't scroll down on the Company Brain page." Layout is CSS, and the
 * component config runs without the Tailwind plugin, so this spec compiles the real Tailwind
 * utilities for every class on the page and injects them: the page is laid out as in the app.
 */
let style: HTMLStyleElement | null = null
async function applyTailwind(): Promise<void> {
  const classes = new Set<string>()
  for (const el of document.querySelectorAll<HTMLElement>('[class]')) {
    for (const c of el.getAttribute('class')?.split(/\s+/) ?? []) if (c) classes.add(c)
  }
  const compiler = await compile(`${theme}\n${preflight}\n@tailwind utilities;`)
  style?.remove()
  style = document.createElement('style')
  style.textContent = compiler.build([...classes])
  document.head.append(style)
}

function detail(id: string): CaptureSubmitResult {
  return {
    id,
    normalizedText: `Thought ${id}`,
    category: 'idea',
    metadata: {},
    cues: [],
    enrichedAt: null,
    entities: [],
    temporalEvents: [],
    linkedThoughts: [],
    attachedFiles: [],
    enrichmentComplete: true,
    gtdProjectLabel: null,
    gtdIsNextAction: false,
    queueStatus: 'complete',
    queueError: null,
  }
}
const ids = Array.from({ length: 30 }, (_, i) => `t${i + 1}`)
const recentThoughts: CaptureRecentThoughtSnippet[] = ids.map((id, i) => ({
  id,
  normalizedText: `Thought ${id}: something the brain took in, long enough to wrap on a phone screen.`,
  category: 'idea',
  createdAt: new Date(Date.UTC(2026, 10, 30 - i)).toISOString(),
  author: 'user',
  source: null,
}))
const recentThoughtDetails = ids.map(detail)

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  appPage.url = new URL('http://localhost/m/memory/capture')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = String(input)
      if (url.startsWith('/api/capture/recent')) return json({ recentThoughts, recentThoughtDetails })
      if (url.startsWith('/api/memory/lightning'))
        return json({
          state: 'card',
          remaining: 3,
          card: {
            id: 'c1',
            kind: 'sort',
            text: 'Change the key battery: still open?',
            why: 'Captured in October.',
            suggestedStep: null,
            answers: ['done', 'drop', 'keep', 'not_now'],
            task: { thoughtId: 't1', title: 'Change the key battery' },
            project: null,
          },
        })
      if (url.startsWith('/api/memory/patterns')) return json({
          status: 'ok',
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
        })
      return json({})
    }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  style?.remove()
  style = null
})

describe('the Company brain page scrolls (wish f05239eb)', () => {
  it.each([
    ['desktop', 1280, 800],
    ['phone', 390, 844],
  ])('on %s the page scrolls down to the last thought', async (_name, width, height) => {
    await browser.viewport(width, height)
    render(Harness, {
      layoutData: { memory: { name: 'Memory', description: '', active: true } },
      pageData: { groundingQuestionEligible: false, recentThoughts, recentThoughtDetails, thoughtCategories: [] },
    } as never)
    await expect.element(browser.getByTestId('lightning-text')).toBeInTheDocument()
    await expect.element(browser.getByTestId('brain-knows-row').nth(29)).toBeInTheDocument()
    await applyTailwind()

    const pane = browser.getByTestId('shell-content').element() as HTMLElement
    expect(pane.scrollHeight).toBeGreaterThan(pane.clientHeight)
    pane.scrollTop = pane.scrollHeight
    await expect.poll(() => pane.scrollTop).toBeGreaterThan(0)

    // One page scroll (wish 7703e12c): scrolled to the end, the last thought is on screen,
    // not clipped away inside the page or left behind in an inner scroller.
    const last = browser.getByTestId('brain-knows-row').nth(29).element() as HTMLElement
    const paneBox = pane.getBoundingClientRect()
    const box = last.getBoundingClientRect()
    expect(box.height).toBeGreaterThan(0)
    expect(box.bottom).toBeLessThanOrEqual(paneBox.bottom + 1)
    expect(box.top).toBeGreaterThanOrEqual(paneBox.top - 1)
    // …and nothing between it and the page clips it (no inner box hiding the list).
    for (let el = last.parentElement; el && el !== pane; el = el.parentElement) {
      const clip = el.getBoundingClientRect()
      if (getComputedStyle(el).overflowY !== 'visible') {
        expect(box.bottom, `clipped by ${el.className}`).toBeLessThanOrEqual(clip.bottom + 1)
      }
    }
  })
})
