import { createReadStream } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { createInflateRaw } from 'node:zlib'

/**
 * Random-access reading of a company export archive (export/company/archive.ts writes it with
 * fflate: stored or deflated entries, a central directory at the end, no zip64). The import reads
 * manifest.json first (it is written last), then each table and file by name, streaming, so a
 * gigabyte archive never sits in memory. Anything this reader does not understand fails loud.
 */

export type ZipEntry = { path: string; method: 0 | 8; compressedSize: number; size: number; localHeaderOffset: number }

const EOCD_SIG = 0x06054b50
const CDH_SIG = 0x02014b50
const LFH_SIG = 0x04034b50

export class ZipReadError extends Error {
  constructor(message: string) {
    super(`company import: ${message}`)
    this.name = 'ZipReadError'
  }
}

async function readAt(fh: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length)
  const { bytesRead } = await fh.read(buf, 0, length, position)
  if (bytesRead !== length) throw new ZipReadError(`the archive ends early (wanted ${length} bytes at ${position})`)
  return buf
}

/** The archive's entries by path, from its central directory. */
export async function readZipIndex(file: string): Promise<Map<string, ZipEntry>> {
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    const tail = Math.min(size, 22 + 0xffff)
    const end = await readAt(fh, size - tail, tail)
    let eocd = -1
    for (let i = end.length - 22; i >= 0; i--) {
      if (end.readUInt32LE(i) === EOCD_SIG) {
        eocd = i
        break
      }
    }
    if (eocd < 0) throw new ZipReadError('this is not a zip archive (no end of central directory)')
    const count = end.readUInt16LE(eocd + 10)
    const cdSize = end.readUInt32LE(eocd + 12)
    const cdOffset = end.readUInt32LE(eocd + 16)
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw new ZipReadError('the archive is a zip64 archive, which a company export never is')
    }
    const cd = await readAt(fh, cdOffset, cdSize)
    const entries = new Map<string, ZipEntry>()
    let p = 0
    for (let n = 0; n < count; n++) {
      if (cd.readUInt32LE(p) !== CDH_SIG) throw new ZipReadError(`central directory entry ${n} is damaged`)
      const method = cd.readUInt16LE(p + 10)
      const compressedSize = cd.readUInt32LE(p + 20)
      const size = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      const localHeaderOffset = cd.readUInt32LE(p + 42)
      const path = cd.toString('utf8', p + 46, p + 46 + nameLen)
      if (method !== 0 && method !== 8) throw new ZipReadError(`${path} uses compression method ${method} (only stored and deflate)`)
      if (entries.has(path)) throw new ZipReadError(`two entries at ${path}`)
      entries.set(path, { path, method, compressedSize, size, localHeaderOffset })
      p += 46 + nameLen + extraLen + commentLen
    }
    return entries
  } finally {
    await fh.close()
  }
}

/** One entry's bytes, streamed (inflated when deflated). */
export async function* readZipEntry(file: string, entry: ZipEntry): AsyncIterable<Uint8Array> {
  const fh = await open(file, 'r')
  let dataStart: number
  try {
    const lfh = await readAt(fh, entry.localHeaderOffset, 30)
    if (lfh.readUInt32LE(0) !== LFH_SIG) throw new ZipReadError(`the local header of ${entry.path} is damaged`)
    dataStart = entry.localHeaderOffset + 30 + lfh.readUInt16LE(26) + lfh.readUInt16LE(28)
  } finally {
    await fh.close()
  }
  if (entry.compressedSize === 0) return
  const raw = createReadStream(file, { start: dataStart, end: dataStart + entry.compressedSize - 1 })
  const stream = entry.method === 8 ? raw.pipe(createInflateRaw()) : raw
  raw.on('error', (e) => stream.destroy(e))
  let bytes = 0
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    bytes += chunk.byteLength
    yield chunk
  }
  if (bytes !== entry.size) throw new ZipReadError(`${entry.path} has ${bytes} bytes, the archive says ${entry.size}`)
}

/** An entry as text (small entries only: manifest.json). */
export async function readZipText(file: string, entry: ZipEntry): Promise<string> {
  const parts: Uint8Array[] = []
  for await (const c of readZipEntry(file, entry)) parts.push(c)
  return Buffer.concat(parts).toString('utf8')
}

/** An entry's JSON Lines, one parsed object at a time. */
export async function* readZipJsonLines(file: string, entry: ZipEntry): AsyncIterable<Record<string, unknown>> {
  const dec = new TextDecoder()
  let rest = ''
  let line = 0
  for await (const chunk of readZipEntry(file, entry)) {
    rest += dec.decode(chunk, { stream: true })
    let nl: number
    while ((nl = rest.indexOf('\n')) >= 0) {
      const text = rest.slice(0, nl)
      rest = rest.slice(nl + 1)
      line++
      if (text.trim()) yield parse(text, entry.path, line)
    }
  }
  rest += dec.decode()
  if (rest.trim()) yield parse(rest, entry.path, line + 1)
}

function parse(text: string, path: string, line: number): Record<string, unknown> {
  try {
    const v = JSON.parse(text) as unknown
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {
    // reported below
  }
  throw new ZipReadError(`${path} line ${line} is not a JSON object`)
}
