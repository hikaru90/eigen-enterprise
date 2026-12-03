import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { contentDateOf, parseExifDate, parsePdfDate, PDF_WINDOW } from './content-date'

const blank = () => sharp({ create: { width: 4, height: 4, channels: 3, background: '#888' } })
const latin1 = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'))

function pdf(info: string): Uint8Array {
  return latin1(
    [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj',
      `3 0 obj << ${info} >> endobj`,
      'trailer << /Root 1 0 R /Info 3 0 R >>',
      '%%EOF',
    ].join('\n'),
  )
}

describe('drive content date: what a file says about when it is from', () => {
  it('reads when a JPEG photo was taken (EXIF DateTimeOriginal)', async () => {
    const bytes = await blank()
      .jpeg()
      .withExif({ IFD0: { Make: 'Camera' }, IFD2: { DateTimeOriginal: '2019:03:14 09:30:00' } })
      .toBuffer()
    expect(await contentDateOf(new Uint8Array(bytes), 'image/jpeg')).toEqual({
      at: new Date('2019-03-14T09:30:00.000Z'),
      kind: 'taken',
    })
  })

  it('reads EXIF from other image containers too (PNG)', async () => {
    const bytes = await blank()
      .png()
      .withExif({ IFD2: { DateTimeOriginal: '2004:11:02 18:00:00' } })
      .toBuffer()
    expect(await contentDateOf(new Uint8Array(bytes), 'image/png')).toEqual({
      at: new Date('2004-11-02T18:00:00.000Z'),
      kind: 'taken',
    })
  })

  it('falls back to the digitized date when there is no original date', async () => {
    const bytes = await blank()
      .jpeg()
      .withExif({ IFD2: { DateTimeDigitized: '1998:07:01 12:00:00' } })
      .toBuffer()
    expect(await contentDateOf(new Uint8Array(bytes), 'image/jpeg')).toEqual({
      at: new Date('1998-07-01T12:00:00.000Z'),
      kind: 'taken',
    })
  })

  it('knows nothing for an image without EXIF', async () => {
    const bytes = await blank().jpeg().toBuffer()
    expect(await contentDateOf(new Uint8Array(bytes), 'image/jpeg')).toBeNull()
  })

  it('knows nothing for bytes that are not the image they claim to be', async () => {
    expect(await contentDateOf(latin1('not an image'), 'image/jpeg')).toBeNull()
  })

  it('reads a PDF’s creation date from its Info dictionary, as the wall clock it says', async () => {
    const bytes = pdf("/Title (Letter) /CreationDate (D:19870512093000+02'00')")
    expect(await contentDateOf(bytes, 'application/pdf')).toEqual({
      at: new Date('1987-05-12T09:30:00.000Z'),
      kind: 'created',
    })
  })

  it('reads a PDF’s XMP CreateDate when the Info dictionary has none', async () => {
    const bytes = latin1(
      '%PDF-1.7\n<x:xmpmeta><rdf:Description xmp:CreateDate="2011-09-30T14:05:00Z"/></x:xmpmeta>\n%%EOF',
    )
    expect(await contentDateOf(bytes, 'application/pdf')).toEqual({
      at: new Date('2011-09-30T14:05:00.000Z'),
      kind: 'created',
    })
  })

  it('knows nothing for a PDF without a creation date', async () => {
    expect(await contentDateOf(pdf('/Title (Untitled)'), 'application/pdf')).toBeNull()
  })

  it('does not look inside other kinds of files', async () => {
    expect(await contentDateOf(latin1('/CreationDate (D:19870512)'), 'text/plain')).toBeNull()
  })
})

describe('drive content date: the date formats', () => {
  it('parses EXIF dates as the wall clock they are, and refuses blanks and nonsense', () => {
    expect(parseExifDate('2019:03:14 09:30:00')).toEqual(new Date('2019-03-14T09:30:00.000Z'))
    expect(parseExifDate('0000:00:00 00:00:00')).toBeNull()
    expect(parseExifDate('    :  :     :  :  ')).toBeNull()
    expect(parseExifDate('2019:13:40 09:30:00')).toBeNull()
  })

  it('parses PDF dates with and without the optional parts', () => {
    expect(parsePdfDate('D:2019')).toEqual(new Date('2019-01-01T00:00:00.000Z'))
    expect(parsePdfDate('D:201903')).toEqual(new Date('2019-03-01T00:00:00.000Z'))
    expect(parsePdfDate('D:20190314093000Z')).toEqual(new Date('2019-03-14T09:30:00.000Z'))
    expect(parsePdfDate("D:20190314093000-05'00'")).toEqual(new Date('2019-03-14T09:30:00.000Z'))
    // Just after midnight on the 1st stays in its own month whatever the offset.
    expect(parsePdfDate("D:20190401001500+02'00'")).toEqual(new Date('2019-04-01T00:15:00.000Z'))
    expect(parsePdfDate('20190314')).toEqual(new Date('2019-03-14T00:00:00.000Z'))
    expect(parsePdfDate('D:20191340')).toBeNull()
    expect(parsePdfDate('yesterday')).toBeNull()
  })
})

describe('drive content date: a large PDF is read only where its dates are (upload speed)', () => {
  const MB = 1024 * 1024
  /** The most bytes any one Buffer#toString turned into a string during the call (a whole-file scan converts 50 MB). */
  let widest = 0
  afterEach(() => vi.restoreAllMocks())
  function watchStrings() {
    widest = 0
    const original = Buffer.prototype.toString
    vi.spyOn(Buffer.prototype, 'toString').mockImplementation(function (this: Buffer, ...args: unknown[]) {
      const [, start = 0, end = this.length] = args as [string?, number?, number?]
      widest = Math.max(widest, Math.min(end, this.length) - Math.max(0, start))
      return (original as (...a: unknown[]) => string).apply(this, args)
    })
  }
  /** `size` bytes of a PDF with `info` placed `at` (head, tail, or a byte offset reached via the xref). */
  function bigPdf(size: number, info: string, where: 'head' | 'tail' | 'middle'): Uint8Array {
    const buf = Buffer.alloc(size, 0x20)
    const head = '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n'
    buf.write(head, 0, 'latin1')
    const obj = `3 0 obj << ${info} >> endobj\n`
    const objAt = where === 'head' ? head.length : where === 'middle' ? Math.floor(size / 2) : size - 4096
    buf.write(obj, objAt, 'latin1')
    const xrefAt = size - 1024
    const xref = `xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000000 00000 f \n${String(objAt).padStart(10, '0')} 00000 n \ntrailer << /Root 1 0 R /Info 3 0 R /Size 4 >>\nstartxref\n${xrefAt}\n%%EOF\n`
    buf.write(xref, xrefAt, 'latin1')
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  it('finds the creation date in the head of a 50 MB PDF fast', async () => {
    const bytes = bigPdf(50 * MB, '/CreationDate (D:20190314)', 'head')
    watchStrings()
    expect(await contentDateOf(bytes, 'application/pdf')).toEqual({ at: new Date('2019-03-14T00:00:00.000Z'), kind: 'created' })
    expect(widest).toBeLessThanOrEqual(PDF_WINDOW)
  })

  it('finds the creation date in the tail of a 50 MB PDF fast', async () => {
    const bytes = bigPdf(50 * MB, '/CreationDate (D:20200101)', 'tail')
    watchStrings()
    expect(await contentDateOf(bytes, 'application/pdf')).toEqual({ at: new Date('2020-01-01T00:00:00.000Z'), kind: 'created' })
    expect(widest).toBeLessThanOrEqual(PDF_WINDOW)
  })

  it('finds an Info dictionary in the middle through the trailer and xref, without scanning the file', async () => {
    const bytes = bigPdf(50 * MB, '/CreationDate (D:20210707)', 'middle')
    watchStrings()
    expect(await contentDateOf(bytes, 'application/pdf')).toEqual({ at: new Date('2021-07-07T00:00:00.000Z'), kind: 'created' })
    expect(widest).toBeLessThanOrEqual(PDF_WINDOW)
  })

  it('a 50 MB PDF without any date is answered fast with null', async () => {
    const bytes = bigPdf(50 * MB, '/Title (x)', 'middle')
    watchStrings()
    expect(await contentDateOf(bytes, 'application/pdf')).toBeNull()
    expect(widest).toBeLessThanOrEqual(PDF_WINDOW)
  })
})
