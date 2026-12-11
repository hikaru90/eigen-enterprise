import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import PptxViewer from './pptx-viewer.svelte'
import { buildPptx, para, ph, sp } from 'eigen-sdk/official/office/pptx/test-utils/build-pptx'

const { readBytes } = vi.hoisted(() => ({
  readBytes: vi.fn<(id: string) => Promise<Uint8Array>>(),
}))
vi.mock('../../client/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../client/api')>()
  return { ...real, driveApi: { ...real.driveApi, readBytes } }
})

const DECK = buildPptx({
  slides: Array.from({ length: 14 }, (_, i) => ({
    shapes: sp({ id: 2, name: 'Title 1', ph: ph('title'), body: para(`Slide title ${i + 1}`) }),
  })),
})
const props = { fileId: 'deck-1', name: 'Long.pptx', canEdit: false, heartbeatMs: 10_000 }

// The Drive file page's preview box: a flex column with only a minimum height (wish c55abde6).
let host: HTMLDivElement
function mountHost() {
  host = document.createElement('div')
  host.style.cssText =
    'display:flex;flex-direction:column;min-height:60vh;overflow:hidden;width:100%'
  document.body.style.margin = '0'
  document.body.append(host)
}
beforeEach(() => {
  readBytes.mockReset()
  readBytes.mockResolvedValue(DECK)
})
afterEach(() => host?.remove())

const inWindow = (el: Element) => {
  const r = el.getBoundingClientRect()
  return r.top >= 0 && r.bottom <= window.innerHeight
}

describe('pptx viewer layout in the Drive preview box', () => {
  it('desktop: the viewer fits the window, the rail scrolls, and a far thumbnail shows its slide in view', async () => {
    await page.viewport(1200, 800)
    mountHost()
    render(PptxViewer, { target: host, props })
    const thumbs = page.getByTestId('pptx-thumb')
    await expect.element(thumbs.nth(0)).toHaveAttribute('aria-current', 'true')
    const viewer = page.getByTestId('pptx-viewer').element()
    expect(viewer.getBoundingClientRect().height).toBeLessThanOrEqual(window.innerHeight)
    const rail = page.getByTestId('pptx-rail').element() as HTMLElement
    expect(getComputedStyle(rail).overflowY).toBe('auto')
    expect(rail.scrollHeight).toBeGreaterThan(rail.clientHeight)
    await thumbs.nth(12).click()
    await expect.element(thumbs.nth(12)).toHaveAttribute('aria-current', 'true')
    await expect.element(page.getByTestId('pptx-slide')).toHaveTextContent('Slide title 13')
    expect(inWindow(page.getByTestId('pptx-slide').element())).toBe(true)
  })

  it('phone: the slide fits the width and the thumbnails are a horizontal strip that scrolls', async () => {
    await page.viewport(390, 700)
    mountHost()
    render(PptxViewer, { target: host, props })
    const thumbs = page.getByTestId('pptx-thumb')
    await expect.element(thumbs.nth(0)).toBeVisible()
    const slide = page.getByTestId('pptx-slide').element()
    expect(slide.getBoundingClientRect().width).toBeLessThanOrEqual(390)
    const rail = page.getByTestId('pptx-rail').element() as HTMLElement
    expect(getComputedStyle(rail).overflowX).toBe('auto')
    expect(rail.scrollWidth).toBeGreaterThan(rail.clientWidth)
    // The strip sits below the slide.
    expect(rail.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      slide.getBoundingClientRect().bottom,
    )
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    await thumbs.nth(5).click()
    await expect.element(page.getByTestId('pptx-slide')).toHaveTextContent('Slide title 6')
    await expect.element(thumbs.nth(5)).toHaveAttribute('aria-current', 'true')
  })
})
