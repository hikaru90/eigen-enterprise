import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DriveApiError } from './api'
import { ServerBusyError, UploadCancelled, UploadConnectionLost } from './upload-manager'
import { retryAfterMs, xhrUpload } from './upload-xhr'

/** The last XMLHttpRequest the code made, answered by the test. */
class FakeXhr {
  static last: FakeXhr
  static all: FakeXhr[] = []
  method = ''
  url = ''
  sent: FormData | Blob | string | null = null
  requestHeaders: Record<string, string> = {}
  setRequestHeader(name: string, value: string) {
    this.requestHeaders[name.toLowerCase()] = value
  }
  status = 0
  responseText = ''
  headers: Record<string, string> = {}
  getResponseHeader(name: string) {
    return this.headers[name.toLowerCase()] ?? null
  }
  aborted = false
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null } = {
    onprogress: null,
  }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  constructor() {
    FakeXhr.last = this
    FakeXhr.all.push(this)
  }
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  send(body: FormData | Blob | string) {
    this.sent = body
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  answer(status: number, body: unknown, headers: Record<string, string> = {}) {
    this.headers = headers
    this.status = status
    this.responseText = JSON.stringify(body)
    this.onload?.()
  }
}

beforeEach(() => {
  FakeXhr.all = []
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
})
afterEach(() => vi.unstubAllGlobals())

const file = new File([new Uint8Array(100)], 'a.txt')

describe('xhrUpload', () => {
  it('posts one file with its folder and onConflict, reports byte progress, and resolves the endpoint’s answer', async () => {
    const progress = vi.fn()
    const done = xhrUpload('f1', file, 'fail', progress, new AbortController().signal)
    const xhr = FakeXhr.last
    expect([xhr.method, xhr.url]).toEqual(['POST', '/api/drive/upload'])
    expect((xhr.sent as FormData).get('folderId')).toBe('f1')
    expect((xhr.sent as FormData).get('onConflict')).toBe('fail')
    expect(((xhr.sent as FormData).get('file') as File).name).toBe('a.txt')
    xhr.upload.onprogress!({ loaded: 40, total: 100, lengthComputable: true })
    expect(progress).toHaveBeenCalledWith(40, 100)
    const result = { uploaded: [], errors: [], conflicts: [] }
    xhr.answer(200, result)
    await expect(done).resolves.toEqual(result)
  })

  it('the top of My drive sends no folderId', () => {
    void xhrUpload(null, file, 'fail', () => {}, new AbortController().signal).catch(() => {})
    expect((FakeXhr.last.sent as FormData).has('folderId')).toBe(false)
  })

  it('a refusal throws the server’s sentence with its status', async () => {
    const done = xhrUpload('f1', file, 'fail', () => {}, new AbortController().signal)
    FakeXhr.last.answer(403, { error: 'You can’t add files to this folder.', code: 'forbidden' })
    const err = await done.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DriveApiError)
    expect(err).toMatchObject({ message: 'You can’t add files to this folder.', status: 403, code: 'forbidden' })
  })

  it('Cancel aborts the request', async () => {
    const abort = new AbortController()
    const done = xhrUpload('f1', file, 'fail', () => {}, abort.signal)
    abort.abort()
    expect(FakeXhr.last.aborted).toBe(true)
    await expect(done).rejects.toBeInstanceOf(UploadCancelled)
  })

  it('a broken connection says so (as UploadConnectionLost, so the manager sends it again)', async () => {
    const done = xhrUpload('f1', file, 'fail', () => {}, new AbortController().signal)
    FakeXhr.last.onerror!()
    const err = await done.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadConnectionLost)
    expect(err).toMatchObject({ message: 'The connection broke off before “a.txt” was uploaded.' })
  })

  it('“not now” (429 with Retry-After, 503 …) throws ServerBusyError with the wait the server asked for', async () => {
    const busy = xhrUpload('f1', file, 'fail', () => {}, new AbortController().signal)
    FakeXhr.last.answer(429, { error: 'Drive is taking in as many uploads as it can right now; send this file again in a few seconds.', code: 'busy' }, { 'retry-after': '3' })
    const err = await busy.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerBusyError)
    expect(err).toBeInstanceOf(DriveApiError)
    expect(err).toMatchObject({ status: 429, code: 'busy', retryAfterMs: 3000 })
    for (const status of [408, 502, 503, 504]) {
      const later = xhrUpload('f1', file, 'fail', () => {}, new AbortController().signal)
      FakeXhr.last.answer(status, null)
      expect(await later.catch((e: unknown) => e)).toMatchObject({ status, retryAfterMs: null })
    }
  })
})

describe('xhrUpload: a file from a folder (wish 39774b9d: folders came up empty)', () => {
  it('sends the file under its own name, never the folder path the browser keeps on it', () => {
    const picked = new File(['x'], 'a.jpg')
    Object.defineProperty(picked, 'webkitRelativePath', { value: 'Trip/day 1/a.jpg' })
    const append = vi.spyOn(FormData.prototype, 'append')
    void xhrUpload('f1', picked, 'fail', () => {}, new AbortController().signal).catch(() => {})
    // Chromium writes a picked folder file's relative path as the multipart filename unless one is given;
    // Drive refuses names with “/”, so every file of the folder was turned down.
    expect(append).toHaveBeenCalledWith('file', picked, 'a.jpg')
    append.mockRestore()
  })
})

describe('xhrUpload: a big file goes up in parts (wish 39774b9d)', () => {
  const PART = 1024
  const big = (n = PART * 2 + 100) => new File([new Uint8Array(n).fill(5)], 'film.mp4', { type: 'video/mp4' })
  const nth = (n: number) => vi.waitFor(() => {
    const x = FakeXhr.all[n]
    if (!x) throw new Error(`no request ${n} yet`)
    return x
  })
  const opts = { partThreshold: PART, waitMs: () => 0 }

  it('opens a session, sends each part at its offset with progress over the whole file, then finishes', async () => {
    const progress = vi.fn()
    const file = big()
    const done = xhrUpload('f1', file, 'fail', progress, new AbortController().signal, opts)
    const openReq = await nth(0)
    expect([openReq.method, openReq.url]).toEqual(['POST', '/api/drive/upload/sessions'])
    expect(JSON.parse(openReq.sent as string)).toEqual({ folderId: 'f1', name: 'film.mp4', size: file.size, mime: 'video/mp4' })
    openReq.answer(200, { id: 's1', partBytes: PART })
    const p1 = await nth(1)
    expect([p1.method, p1.url]).toEqual(['PUT', '/api/drive/upload/sessions/s1?offset=0'])
    expect((p1.sent as Blob).size).toBe(PART)
    p1.upload.onprogress!({ loaded: 512, total: PART, lengthComputable: true })
    expect(progress).toHaveBeenLastCalledWith(512, file.size)
    p1.answer(200, { received: PART })
    const p2 = await nth(2)
    expect(p2.url).toBe(`/api/drive/upload/sessions/s1?offset=${PART}`)
    p2.answer(200, { received: PART * 2 })
    const p3 = await nth(3)
    expect((p3.sent as Blob).size).toBe(100)
    p3.answer(200, { received: file.size })
    const fin = await nth(4)
    expect([fin.method, fin.url]).toEqual(['POST', '/api/drive/upload/sessions/s1/finish'])
    expect(JSON.parse(fin.sent as string)).toEqual({ onConflict: 'fail' })
    const result = { uploaded: [{ id: 'v1' }], errors: [], conflicts: [] }
    fin.answer(200, result)
    await expect(done).resolves.toEqual(result)
  })

  it('a part that broke off resumes at what the server has, not from the start', async () => {
    const done = xhrUpload('f1', big(), 'fail', () => {}, new AbortController().signal, opts)
    ;(await nth(0)).answer(200, { id: 's1', partBytes: PART })
    ;(await nth(1)).onerror!()
    const ask = await nth(2)
    expect([ask.method, ask.url]).toEqual(['GET', '/api/drive/upload/sessions/s1'])
    ask.answer(200, { received: 300 })
    const resumed = await nth(3)
    expect(resumed.url).toBe('/api/drive/upload/sessions/s1?offset=300')
    expect((resumed.sent as Blob).size).toBe(PART)
    resumed.answer(200, { received: 300 + PART })
    const next = await nth(4)
    expect(next.url).toBe(`/api/drive/upload/sessions/s1?offset=${300 + PART}`)
    next.answer(200, { received: PART * 2 + 100 })
    ;(await nth(5)).answer(200, { uploaded: [], errors: [], conflicts: [] })
    await done
  })

  it('a wrong offset (409) jumps to what the server has; 429 waits and sends the part again', async () => {
    const done = xhrUpload('f1', big(), 'fail', () => {}, new AbortController().signal, opts)
    ;(await nth(0)).answer(200, { id: 's1', partBytes: PART })
    ;(await nth(1)).answer(429, { error: 'busy', code: 'busy' }, { 'retry-after': '0' })
    expect((await nth(2)).url).toBe('/api/drive/upload/sessions/s1?offset=0')
    FakeXhr.all[2]!.answer(409, { error: 'The server has 2048 bytes', code: 'offset', received: PART * 2 })
    const jumped = await nth(3)
    expect(jumped.url).toBe(`/api/drive/upload/sessions/s1?offset=${PART * 2}`)
    jumped.answer(200, { received: PART * 2 + 100 })
    ;(await nth(4)).answer(200, { uploaded: [], errors: [], conflicts: [] })
    await done
  })

  it('a file over Drive’s maximum is refused when the session opens, with the server’s sentence', async () => {
    const done = xhrUpload('f1', big(), 'fail', () => {}, new AbortController().signal, opts)
    ;(await nth(0)).answer(413, { error: '“film.mp4” is 6 GB; files can be at most 5 GB.', code: 'too_large' })
    const err = await done.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DriveApiError)
    expect(err).toMatchObject({ status: 413, message: '“film.mp4” is 6 GB; files can be at most 5 GB.' })
  })

  it('a session the server lost (404) is a broken connection: the manager sends the file again, saying why', async () => {
    const done = xhrUpload('f1', big(), 'fail', () => {}, new AbortController().signal, opts)
    ;(await nth(0)).answer(200, { id: 's1', partBytes: PART })
    ;(await nth(1)).answer(404, { error: 'This upload is no longer on the server; send the file again.', code: 'not_found' })
    const err = await done.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadConnectionLost)
    expect(err).toMatchObject({ message: 'This upload is no longer on the server; send the file again.' })
  })

  it('after a clash, the answer finishes the same session: the file is not sent again', async () => {
    const file = big(PART + 1)
    const first = xhrUpload('f1', file, 'fail', () => {}, new AbortController().signal, opts)
    ;(await nth(0)).answer(200, { id: 's1', partBytes: PART })
    ;(await nth(1)).answer(200, { received: PART })
    ;(await nth(2)).answer(200, { received: PART + 1 })
    const clash = { uploaded: [], errors: [], conflicts: [{ name: 'film.mp4', error: 'exists', existing: { id: 'old' } }] }
    ;(await nth(3)).answer(200, clash)
    await expect(first).resolves.toEqual(clash)
    const again = xhrUpload('f1', file, 'replace', () => {}, new AbortController().signal, opts)
    const fin = await nth(4)
    expect([fin.method, fin.url]).toEqual(['POST', '/api/drive/upload/sessions/s1/finish'])
    expect(JSON.parse(fin.sent as string)).toEqual({ onConflict: 'replace' })
    fin.answer(200, { uploaded: [{ id: 'v1' }], errors: [], conflicts: [] })
    await expect(again).resolves.toMatchObject({ uploaded: [{ id: 'v1' }] })
  })

  it('Cancel aborts the running part and drops the session on the server', async () => {
    const abort = new AbortController()
    const done = xhrUpload('f1', big(), 'fail', () => {}, abort.signal, opts)
    ;(await nth(0)).answer(200, { id: 's1', partBytes: PART })
    const p1 = await nth(1)
    abort.abort()
    expect(p1.aborted).toBe(true)
    await expect(done).rejects.toBeInstanceOf(UploadCancelled)
    const drop = await nth(2)
    expect([drop.method, drop.url]).toEqual(['DELETE', '/api/drive/upload/sessions/s1'])
  })
})

describe('retryAfterMs', () => {
  it('reads whole seconds or an HTTP date; nothing readable is null', () => {
    const now = Date.parse('2026-12-03T22:00:00Z')
    expect(retryAfterMs('5', now)).toBe(5000)
    expect(retryAfterMs('Thu, 03 Dec 2026 22:00:10 GMT', now)).toBe(10_000)
    expect(retryAfterMs('Thu, 03 Dec 2026 21:00:00 GMT', now)).toBe(0)
    expect(retryAfterMs(null, now)).toBeNull()
    expect(retryAfterMs('soon', now)).toBeNull()
  })
})
