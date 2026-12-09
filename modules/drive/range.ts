/**
 * HTTP byte ranges for Drive content (video seeking, RFC 9110 §14): one
 * range per request — "bytes=a-b", "bytes=a-", "bytes=-n". Several ranges
 * are answered with the whole file (allowed: a server may ignore Range);
 * a well-formed range that starts past the end is unsatisfiable (416).
 */

export type ByteRange =
  | { kind: 'none' }
  | { kind: 'range'; start: number; end: number }
  | { kind: 'unsatisfiable' }

const SINGLE = /^bytes=(\d*)-(\d*)$/

export function parseRange(header: string | null, size: number): ByteRange {
  if (header === null) return { kind: 'none' }
  const m = SINGLE.exec(header.trim())
  if (!m) return { kind: 'none' }
  const [, a, b] = m
  if (a === '' && b === '') return { kind: 'none' }
  if (a === '') {
    const n = Number(b)
    if (n === 0 || size === 0) return { kind: 'unsatisfiable' }
    return { kind: 'range', start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(a)
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1)
  if (b !== '' && Number(b) < start) return { kind: 'none' }
  if (start >= size) return { kind: 'unsatisfiable' }
  return { kind: 'range', start, end }
}

/** Bytes start..end (inclusive) of a chunk stream; stops reading once past the end. */
export async function* sliceStream(
  chunks: AsyncIterable<Uint8Array>,
  start: number,
  end: number,
): AsyncIterable<Uint8Array> {
  let offset = 0
  for await (const chunk of chunks) {
    const from = offset
    offset += chunk.byteLength
    if (offset <= start) continue
    const lo = Math.max(0, start - from)
    const hi = Math.min(chunk.byteLength, end + 1 - from)
    if (hi > lo) yield chunk.subarray(lo, hi)
    if (offset > end) return
  }
}

/** An async chunk stream as a web ReadableStream (pulled on demand: memory stays flat). */
export function toReadable(chunks: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const it = chunks[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await it.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() {
      await it.return?.()
    },
  })
}
