/**
 * An upload's body, read once into one buffer and refused as soon as it is
 * too large (by its Content-Length before a byte is read, else while
 * reading), then split as multipart/form-data without copying: each file's
 * bytes are a view into that one buffer, which goes on to the blob store.
 * `request.formData()` + `file.arrayBuffer()` held every file twice and read
 * the whole body before any size check.
 */
import { DriveError, formatBytes } from './service'

const tooLarge = (size: number | null, fileLimit: number) =>
  new DriveError(
    'too_large',
    size === null
      ? `That upload is more than ${formatBytes(fileLimit)}; files can be at most ${formatBytes(fileLimit)}.`
      : `That upload is ${formatBytes(size)}; files can be at most ${formatBytes(fileLimit)}.`,
  )

/**
 * The request body as one Buffer, at most `limit` bytes (DriveError
 * too_large → 413 otherwise; its sentence names `fileLimit`, the file size
 * people know, when the body may carry a little more than the file).
 */
export async function readBodyBounded(request: Request, limit: number, fileLimit = limit): Promise<Buffer> {
  const declared = request.headers.get('content-length')
  const length = declared === null ? null : Number(declared)
  if (length !== null && (!Number.isSafeInteger(length) || length < 0))
    throw new DriveError('invalid', 'The upload’s Content-Length is not a number of bytes.')
  if (length !== null && length > limit) throw tooLarge(length, fileLimit)
  if (!request.body) return Buffer.alloc(0)
  const reader = request.body.getReader()
  // With a declared length the bytes go straight into their final buffer; without one, chunks are joined once.
  const into = length !== null ? Buffer.allocUnsafe(length) : null
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit || (length !== null && total > length)) {
      await reader.cancel().catch(() => {})
      if (total > limit) throw tooLarge(null, fileLimit)
      throw new DriveError('invalid', 'The upload is longer than its Content-Length says.')
    }
    if (into) into.set(value, total - value.byteLength)
    else chunks.push(value)
  }
  if (into) {
    if (total !== length) throw new DriveError('invalid', 'The upload ended before its Content-Length.')
    return into
  }
  return Buffer.concat(chunks, total)
}

export type MultipartFile = { name: string; type: string; bytes: Uint8Array }
export type Multipart = { field(name: string): string | null; files: MultipartFile[]; fileField: string }

const notMultipart = () => new DriveError('invalid', 'Send the files as a multipart form.')

/** Browsers escape `"`, CR and LF in a part's name/filename (HTML's multipart encoding). */
const unescapeName = (s: string) => s.replace(/%22/g, '"').replace(/%0D/gi, '\r').replace(/%0A/gi, '\n')

function dispositionParam(header: string, key: string): string | null {
  const m = new RegExp(`;\\s*${key}="((?:[^"\\\\]|\\\\.)*)"`, 'i').exec(header)
  if (m) return unescapeName(m[1]!.replace(/\\(.)/g, '$1'))
  const star = new RegExp(`;\\s*${key}\\*=(?:UTF-8|utf-8)''([^;\\s]*)`).exec(header)
  if (star) return decodeURIComponent(star[1]!)
  return null
}

/**
 * Splits a multipart/form-data body. Fields come back by name; parts named
 * `fileField` with a filename come back as files whose bytes view `body`.
 */
export function parseMultipart(body: Buffer, contentType: string | null, fileField = 'file'): Multipart {
  const m = /^multipart\/form-data\s*;.*?boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? '')
  if (!m) throw notMultipart()
  const delimiter = Buffer.from(`--${m[1] ?? m[2]}`, 'latin1')
  const fields = new Map<string, string>()
  const files: MultipartFile[] = []
  let at = body.indexOf(delimiter)
  if (at < 0) throw notMultipart()
  const next = Buffer.from(`\r\n--${m[1] ?? m[2]}`, 'latin1')
  for (;;) {
    at += delimiter.length
    if (body[at] === 0x2d && body[at + 1] === 0x2d) break // "--": the closing delimiter
    if (body[at] !== 0x0d || body[at + 1] !== 0x0a) throw notMultipart()
    const headersEnd = body.indexOf('\r\n\r\n', at + 2, 'latin1')
    if (headersEnd < 0) throw notMultipart()
    const headers = body.toString('utf8', at + 2, headersEnd).split('\r\n')
    const end = body.indexOf(next, headersEnd + 4)
    if (end < 0) throw notMultipart()
    const header = (name: string) =>
      headers.find((h) => h.toLowerCase().startsWith(`${name}:`))?.slice(name.length + 1).trim() ?? null
    const disposition = header('content-disposition')
    const name = disposition ? dispositionParam(disposition, 'name') : null
    if (!name) throw notMultipart()
    const filename = dispositionParam(disposition!, 'filename')
    const start = headersEnd + 4
    if (filename !== null) {
      if (name === fileField)
        files.push({
          name: filename,
          type: header('content-type') ?? '',
          bytes: new Uint8Array(body.buffer, body.byteOffset + start, end - start),
        })
    } else if (!fields.has(name)) fields.set(name, body.toString('utf8', start, end))
    at = end + 2 // past "\r\n": `at` is at the next delimiter
  }
  return { field: (name) => fields.get(name) ?? null, files, fileField }
}
