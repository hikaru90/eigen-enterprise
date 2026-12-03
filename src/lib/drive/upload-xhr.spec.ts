import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DriveApiError } from './api'
import { UploadCancelled } from './upload-manager'
import { xhrUpload } from './upload-xhr'

/** The last XMLHttpRequest the code made, answered by the test. */
class FakeXhr {
  static last: FakeXhr
  method = ''
  url = ''
  sent: FormData | null = null
  status = 0
  responseText = ''
  aborted = false
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null } = {
    onprogress: null,
  }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  constructor() {
    FakeXhr.last = this
  }
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  send(body: FormData) {
    this.sent = body
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  answer(status: number, body: unknown) {
    this.status = status
    this.responseText = JSON.stringify(body)
    this.onload?.()
  }
}

beforeEach(() => vi.stubGlobal('XMLHttpRequest', FakeXhr))
afterEach(() => vi.unstubAllGlobals())

const file = new File([new Uint8Array(100)], 'a.txt')

describe('xhrUpload', () => {
  it('posts one file with its folder and onConflict, reports byte progress, and resolves the endpoint’s answer', async () => {
    const progress = vi.fn()
    const done = xhrUpload('f1', file, 'fail', progress, new AbortController().signal)
    const xhr = FakeXhr.last
    expect([xhr.method, xhr.url]).toEqual(['POST', '/api/drive/upload'])
    expect(xhr.sent!.get('folderId')).toBe('f1')
    expect(xhr.sent!.get('onConflict')).toBe('fail')
    expect((xhr.sent!.get('file') as File).name).toBe('a.txt')
    xhr.upload.onprogress!({ loaded: 40, total: 100, lengthComputable: true })
    expect(progress).toHaveBeenCalledWith(40, 100)
    const result = { uploaded: [], errors: [], conflicts: [] }
    xhr.answer(200, result)
    await expect(done).resolves.toEqual(result)
  })

  it('the top of My drive sends no folderId', () => {
    void xhrUpload(null, file, 'fail', () => {}, new AbortController().signal).catch(() => {})
    expect(FakeXhr.last.sent!.has('folderId')).toBe(false)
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

  it('a broken connection says so', async () => {
    const done = xhrUpload('f1', file, 'fail', () => {}, new AbortController().signal)
    FakeXhr.last.onerror!()
    await expect(done).rejects.toThrow('The connection broke off before “a.txt” was uploaded.')
  })
})
