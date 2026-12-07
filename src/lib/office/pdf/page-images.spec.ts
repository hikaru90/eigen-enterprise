import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { PDF_IMAGE_MAX_PAGES, pdfPageImages, PdfTooManyPagesError } from './page-images'

async function pdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= pages; i++) doc.addPage([595, 842]).drawText(`Page ${i}`, { x: 60, y: 700, size: 40, font })
  return doc.save()
}

describe('a PDF as page images (for vision models without PDF input)', () => {
  it('draws one JPEG per page', async () => {
    // A Node Buffer, as the gateway passes it.
    const images = await pdfPageImages(Buffer.from(await pdf(2)))
    expect(images).toHaveLength(2)
    for (const i of images) expect([...i.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff])
    expect(images[0]!.equals(images[1]!)).toBe(false)
  })

  it('says so when there are too many pages, instead of reading only some', async () => {
    await expect(pdfPageImages(await pdf(PDF_IMAGE_MAX_PAGES + 1))).rejects.toBeInstanceOf(PdfTooManyPagesError)
  })
})
