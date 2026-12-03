import { describe, expect, it } from 'vitest'
import { DriveError } from './service'
import { parseMultipart, readBodyBounded } from './upload-body'

const streamOf = (chunks: Uint8Array[], onPull?: () => void) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(ch)
      c.close()
    },
    pull: onPull,
  })

describe('drive upload body: read once, bounded', () => {
  it('refuses a body whose Content-Length is over the limit before reading a byte (413)', async () => {
    let read = false
    const body = new ReadableStream<Uint8Array>({
      pull() {
        read = true
      },
    }, { highWaterMark: 0 })
    const req = new Request('http://x/', { method: 'POST', body, headers: { 'content-length': '2000' }, duplex: 'half' } as RequestInit)
    const err = await readBodyBounded(req, 1000).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DriveError)
    expect(err).toMatchObject({ code: 'too_large' })
    expect(read).toBe(false)
  })

  it('stops reading as soon as a body without a length passes the limit', async () => {
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++
        c.enqueue(new Uint8Array(400))
      },
    })
    const req = new Request('http://x/', { method: 'POST', body, duplex: 'half' } as RequestInit)
    await expect(readBodyBounded(req, 1000)).rejects.toMatchObject({ code: 'too_large' })
    expect(pulled).toBeLessThanOrEqual(4)
  })

  it('returns the whole body as one buffer', async () => {
    const req = new Request('http://x/', { method: 'POST', body: streamOf([new Uint8Array([1, 2]), new Uint8Array([3])]), duplex: 'half' } as RequestInit)
    expect([...(await readBodyBounded(req, 1000))]).toEqual([1, 2, 3])
  })

  it('a body longer than its Content-Length is refused, not truncated', async () => {
    const req = new Request('http://x/', { method: 'POST', body: streamOf([new Uint8Array(10)]), headers: { 'content-length': '5' }, duplex: 'half' } as RequestInit)
    await expect(readBodyBounded(req, 1000)).rejects.toBeInstanceOf(DriveError)
  })
})

describe('drive upload body: multipart as browsers send it', () => {
  async function encoded(form: FormData) {
    const res = new Response(form)
    return { body: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type')! }
  }

  it('reads fields and files; a file’s bytes are a view into the one body buffer, not a copy', async () => {
    const form = new FormData()
    form.append('folderId', 'reports')
    form.append('onConflict', 'fail')
    const bin = new Uint8Array(70_000).map((_, i) => i % 251)
    form.append('file', new File([bin], 'Bericht “Q3” – ä.pdf', { type: 'application/pdf' }))
    form.append('file', new File(['\r\n--x\r\n'], 'b.txt', { type: 'text/plain' }))
    const { body, type } = await encoded(form)
    const parsed = parseMultipart(body, type)
    expect(parsed.field('folderId')).toBe('reports')
    expect(parsed.field('onConflict')).toBe('fail')
    expect(parsed.field('missing')).toBeNull()
    expect(parsed.files.map((f) => [f.name, f.type, f.bytes.byteLength])).toEqual([
      ['Bericht “Q3” – ä.pdf', 'application/pdf', 70_000],
      ['b.txt', 'text/plain', 7],
    ])
    expect(Buffer.from(parsed.files[0]!.bytes).equals(Buffer.from(bin))).toBe(true)
    expect(new TextDecoder().decode(parsed.files[1]!.bytes)).toBe('\r\n--x\r\n')
    expect(parsed.files[0]!.bytes.buffer).toBe(body.buffer)
  })

  it('reads quotes and line breaks in names as browsers escape them', async () => {
    const form = new FormData()
    form.append('file', new File(['x'], 'say "hi".txt'))
    const { body, type } = await encoded(form)
    expect(parseMultipart(body, type).files[0]!.name).toBe('say "hi".txt')
  })

  it('refuses what is not a multipart form', () => {
    expect(() => parseMultipart(Buffer.from('{}'), 'application/json')).toThrow(DriveError)
    expect(() => parseMultipart(Buffer.from('garbage'), 'multipart/form-data; boundary=abc')).toThrow(DriveError)
  })
})
