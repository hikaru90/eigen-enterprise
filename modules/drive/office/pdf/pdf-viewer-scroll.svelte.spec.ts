import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { makePdf } from 'eigen-sdk/official/office/pdf/fixtures'
import PdfViewer from './pdf-viewer.svelte'

const { readBytes } = vi.hoisted(() => ({
  readBytes: vi.fn<(id: string) => Promise<Uint8Array>>(),
}))
vi.mock('../../client/api', () => ({ driveApi: { readBytes } }))

// The Drive file page's preview box: a flex column with only a minimum height (wish dd630b61).
let host: HTMLDivElement
beforeEach(async () => {
  await page.viewport(1200, 800)
  host = document.createElement('div')
  host.style.cssText =
    'display:flex;flex-direction:column;min-height:60vh;overflow:hidden;width:1000px'
  document.body.append(host)
})
afterEach(() => host.remove())

describe('PDF viewer in the Drive preview box', () => {
  it('stays within the window and scrolls through every page', async () => {
    const pages = Array.from({ length: 8 }, (_, i) => ({
      lines: [`Page ${i + 1}`],
      size: [612, 792] as [number, number],
    }))
    readBytes.mockResolvedValue(await makePdf(pages))
    render(PdfViewer, {
      target: host,
      props: { fileId: 'f1', name: 'long.pdf', canEdit: false, heartbeatMs: 10_000 },
    })
    await expect.element(page.getByTestId('pdf-viewer')).toHaveAttribute('data-status', 'ready')
    const viewer = page.getByTestId('pdf-viewer').element() as HTMLElement
    const scroller = page.getByTestId('pdf-pages').element() as HTMLElement
    expect(viewer.getBoundingClientRect().height).toBeLessThanOrEqual(window.innerHeight)
    expect(getComputedStyle(scroller).overflowY).toBe('auto')
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
    scroller.scrollTop = scroller.scrollHeight
    await expect.poll(() => scroller.scrollTop).toBeGreaterThan(0)
  })
})
