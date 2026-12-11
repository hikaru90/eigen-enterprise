import { openPdf } from 'eigen-sdk/official/office/pdf/pdfjs'

/**
 * A PDF post's pages as slide images (wish 55fdb281: LinkedIn shows a PDF as a
 * document carousel). Each page is drawn by pdf.js at about the 1080 px a
 * carousel slide has, as a PNG data URL. A password-protected PDF can't be a
 * post (LinkedIn can't open it either) and fails loud.
 *
 * The library's small view shows page 1 only (wish 4c15dd29), drawn smaller,
 * with the same lazily loaded pdf.js Drive uses, so no extra bundle.
 */
export type PdfPages = (url: string) => Promise<string[]>
/** Page 1 of a PDF as an image URL, for a thumbnail. */
export type PdfThumbnail = (url: string) => Promise<string>

const SLIDE_WIDTH = 1080
const THUMB_WIDTH = 480

async function renderPages(url: string, width: number, maxPages: number): Promise<string[]> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Loading the PDF failed (HTTP ${res.status}).`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  let locked = false
  const task = await openPdf(bytes, () => {
    locked = true
    void task.destroy()
  })
  let doc
  try {
    doc = await task.promise
  } catch (err) {
    if (locked) throw new Error('This PDF needs a password, so its pages can’t be shown.', { cause: err })
    throw err
  }
  try {
    const pages: string[] = []
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: width / base.width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      await page.render({ canvas, viewport }).promise
      pages.push(canvas.toDataURL('image/png'))
      page.cleanup()
    }
    return pages
  } finally {
    await task.destroy()
  }
}

export const renderPdfPages: PdfPages = (url) => renderPages(url, SLIDE_WIDTH, Infinity)

export const renderPdfFirstPage: PdfThumbnail = async (url) => {
  const [first] = await renderPages(url, THUMB_WIDTH, 1)
  if (!first) throw new Error('This PDF has no pages to show.')
  return first
}
