import { describe, expect, it, vi } from 'vitest'
import { DriveApiError, type DriveItem, type OnConflict, type UploadResult } from './api'
import { entriesFromPicked, planUpload } from './upload'
import { createUploadManager, UploadCancelled, type SendFile, type UploadManager } from './upload-manager'

const file = (name: string, relative = '', size = 10) => {
  const f = new File([new Uint8Array(size)], name)
  if (relative) Object.defineProperty(f, 'webkitRelativePath', { value: relative })
  return f
}
const item = (id: string, name: string, type: 'file' | 'folder' = 'file'): DriveItem => ({
  type,
  id,
  name,
  parentId: null,
  ownerId: 'u1',
  updatedAt: '2026-12-01T00:00:00.000Z',
  trashedAt: null,
})

type Call = {
  folderId: string | null
  file: File
  onConflict: OnConflict
  progress: (loaded: number, total: number) => void
  signal: AbortSignal
  ok: (r: UploadResult) => void
  fail: (e: unknown) => void
}

/** A server whose every upload waits until the test answers it. */
function harness(opts: { concurrency?: number } = {}) {
  const calls: Call[] = []
  const send: SendFile = (folderId, file, onConflict, progress, signal) =>
    new Promise((ok, fail) => {
      calls.push({ folderId, file, onConflict, progress, signal, ok, fail })
      signal.addEventListener('abort', () => fail(new UploadCancelled()))
    })
  let n = 0
  const createFolder = vi.fn(async (_parent: string | null, name: string) => item(`d${++n}`, name, 'folder'))
  const refresh = vi.fn(async () => {})
  const listeners = new Map<string, EventListener>()
  const win = {
    addEventListener: vi.fn((t: string, l: EventListener) => listeners.set(t, l)),
    removeEventListener: vi.fn((t: string) => listeners.delete(t)),
  }
  const manager = createUploadManager({
    send,
    createFolder,
    concurrency: opts.concurrency ?? 3,
    idleRefreshMs: 0,
    busyRefreshMs: 60_000,
    win,
  })
  const stop = manager.setRefresher(refresh)
  const landedOk = (c: Call, outcome: 'created' | 'replaced' | 'kept_both' = 'created', name = c.file.name) =>
    c.ok({ uploaded: [{ ...item(`u-${name}`, name), outcome }], errors: [], conflicts: [] })
  return { manager, calls, createFolder, refresh, listeners, win, landedOk, stop }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const picked = (...files: File[]) => planUpload(entriesFromPicked(files))
const statuses = (m: UploadManager) => m.snapshot().jobs.map((j) => `${j.name}:${j.status}`)

describe('upload manager: uploads in the background', () => {
  it('runs at most 3 files at once and starts the next as one finishes; each into the folder it was added for', async () => {
    const h = harness()
    h.manager.add(picked(file('a'), file('b'), file('c'), file('d'), file('e')), 'f1')
    await flush()
    expect(h.calls.map((c) => c.file.name)).toEqual(['a', 'b', 'c'])
    expect(h.calls.every((c) => c.folderId === 'f1' && c.onConflict === 'fail')).toBe(true)
    h.landedOk(h.calls[1]!)
    await flush()
    expect(h.calls.map((c) => c.file.name)).toEqual(['a', 'b', 'c', 'd'])
    expect(statuses(h.manager)).toEqual(['a:uploading', 'b:done', 'c:uploading', 'd:uploading', 'e:queued'])
  })

  it('a second upload started meanwhile joins the same queue (nothing waits for the first to finish)', async () => {
    const h = harness({ concurrency: 3 })
    h.manager.add(picked(file('a')), 'f1')
    h.manager.add(picked(file('b')), 'f2')
    await flush()
    expect(h.calls.map((c) => [c.folderId, c.file.name])).toEqual([
      ['f1', 'a'],
      ['f2', 'b'],
    ])
  })

  it('reports progress per byte, per file and for everything', async () => {
    const h = harness()
    h.manager.add(picked(file('a', '', 100), file('b', '', 300)), null)
    await flush()
    h.calls[0]!.progress(50, 100)
    h.calls[1]!.progress(30, 300)
    const s = h.manager.snapshot()
    expect(s.jobs.map((j) => j.loaded)).toEqual([50, 30])
    expect(s.summary).toEqual({ total: 2, done: 0, failed: 0, active: 2, loaded: 80, size: 400 })
  })

  it('what landed is offered for the listing at once, then dropped once the listing is refreshed', async () => {
    const h = harness()
    h.manager.add(picked(file('a')), 'f1')
    await flush()
    let landedSeen: string[] = []
    h.refresh.mockImplementation(async () => {
      landedSeen = h.manager.snapshot().landed.map((l) => `${l.folderId}:${l.item.name}`)
    })
    h.landedOk(h.calls[0]!)
    await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1))
    expect(landedSeen).toEqual(['f1:a'])
    await flush()
    expect(h.manager.snapshot().landed).toEqual([])
  })

  it('a batch refreshes the listing once, when the queue is idle, not once per file', async () => {
    const h = harness()
    h.manager.add(picked(file('a'), file('b'), file('c'), file('d')), null)
    await flush()
    for (let i = 0; i < 4; i++) {
      h.landedOk(h.calls[i]!)
      await flush()
    }
    await flush()
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })

  it('a long batch still refreshes while it runs, at most once per busy interval', async () => {
    vi.useFakeTimers()
    try {
      const calls: Call[] = []
      const refresh = vi.fn(async () => {})
      const m = createUploadManager({
        send: (folderId, file, onConflict, progress, signal) =>
          new Promise((ok, fail) => calls.push({ folderId, file, onConflict, progress, signal, ok, fail })),
        createFolder: async () => item('x', 'x', 'folder'),
        concurrency: 1,
        idleRefreshMs: 0,
        busyRefreshMs: 1000,
        win: null,
      })
      m.setRefresher(refresh)
      m.add(picked(file('a'), file('b'), file('c')), null)
      await vi.advanceTimersByTimeAsync(0)
      calls[0]!.ok({ uploaded: [{ ...item('1', 'a'), outcome: 'created' }], errors: [], conflicts: [] })
      await vi.advanceTimersByTimeAsync(10)
      calls[1]!.ok({ uploaded: [{ ...item('2', 'b'), outcome: 'created' }], errors: [], conflicts: [] })
      await vi.advanceTimersByTimeAsync(10)
      expect(refresh).toHaveBeenCalledTimes(0)
      await vi.advanceTimersByTimeAsync(1000)
      expect(refresh).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a refresh that fails is shown, never swallowed', async () => {
    const h = harness()
    h.refresh.mockRejectedValue(new Error('The server did not answer.'))
    h.manager.add(picked(file('a')), null)
    await flush()
    h.landedOk(h.calls[0]!)
    await vi.waitFor(() =>
      expect(h.manager.snapshot().refreshError).toBe('Couldn’t refresh the list: The server did not answer.'),
    )
  })

  it('recreates a picked folder’s tree first, then uploads each file into its own folder; created folders land too', async () => {
    const h = harness()
    h.manager.add(picked(file('a', 'T/a'), file('b', 'T/sub/b'), file('c')), 'target')
    await vi.waitFor(() => expect(h.calls).toHaveLength(3))
    expect(h.createFolder.mock.calls).toEqual([
      ['target', 'T'],
      ['d1', 'sub'],
    ])
    expect(h.calls.map((c) => [c.folderId, c.file.name])).toEqual([
      ['d1', 'a'],
      ['d2', 'b'],
      ['target', 'c'],
    ])
    expect(h.manager.snapshot().jobs.map((j) => j.path)).toEqual(['T/a', 'T/sub/b', 'c'])
    expect(h.manager.snapshot().landed.map((l) => `${l.folderId}:${l.item.name}`)).toEqual(['target:T', 'd1:sub'])
  })

  it('a folder that can’t be created: it and its files are failed with why, its siblings still go up', async () => {
    const h = harness()
    h.createFolder.mockImplementation(async (_p, name) => {
      if (name === 'bad') throw new DriveApiError('A name can’t contain / or \\.', 400, 'invalid', null)
      return item('ok', name, 'folder')
    })
    h.manager.add(picked(file('x', 'bad/x'), file('y', 'good/y')), null)
    await vi.waitFor(() => expect(h.calls).toHaveLength(1))
    expect(h.calls[0]!.file.name).toBe('y')
    const jobs = h.manager.snapshot().jobs
    expect(jobs.map((j) => [j.path, j.status, j.error])).toEqual([
      ['bad', 'failed', 'Couldn’t create this folder: A name can’t contain / or \\.'],
      ['bad/x', 'failed', 'not uploaded: its folder “bad” couldn’t be created'],
      ['good/y', 'uploading', null],
    ])
  })

  it('names a file the server turned down (too large) and carries on; a bare 413 says the request limit', async () => {
    const h = harness()
    h.manager.add(picked(file('huge.bin'), file('giant.bin', '', 2048), file('ok')), null)
    await flush()
    h.calls[0]!.ok({ uploaded: [], errors: ['“huge.bin” is 120 MB; files can be at most 100 MB.'], conflicts: [] })
    h.calls[1]!.fail(new DriveApiError('Drive request failed (413).', 413, null, null))
    h.landedOk(h.calls[2]!)
    await flush()
    expect(h.manager.snapshot().jobs.map((j) => [j.name, j.status, j.error])).toEqual([
      ['huge.bin', 'failed', '“huge.bin” is 120 MB; files can be at most 100 MB.'],
      ['giant.bin', 'failed', '“giant.bin” is 2.0 KB, more than the server takes in one upload.'],
      ['ok', 'done', null],
    ])
  })

  it('a refusal not about one file (no access) stops the rest of that upload, each named; Retry sends it again', async () => {
    const h = harness({ concurrency: 1 })
    h.manager.add(picked(file('a'), file('b')), 'f1')
    await flush()
    h.calls[0]!.fail(new DriveApiError('You can’t add files to this folder.', 403, 'forbidden', null))
    await flush()
    expect(h.manager.snapshot().jobs.map((j) => [j.name, j.status, j.error])).toEqual([
      ['a', 'failed', 'You can’t add files to this folder.'],
      ['b', 'failed', 'not uploaded: the upload stopped (You can’t add files to this folder.)'],
    ])
    expect(h.calls).toHaveLength(1)
    const b = h.manager.snapshot().jobs[1]!
    h.manager.retry(b.id)
    await flush()
    expect(h.calls.map((c) => c.file.name)).toEqual(['a', 'b'])
    h.landedOk(h.calls[1]!)
    await flush()
    expect(statuses(h.manager)).toEqual(['a:failed', 'b:done'])
  })

  it('Cancel stops a running file (its request is aborted) or a queued one; the others carry on', async () => {
    const h = harness({ concurrency: 1 })
    h.manager.add(picked(file('a'), file('b'), file('c')), null)
    await flush()
    const [a, b] = h.manager.snapshot().jobs
    h.manager.cancel(b!.id)
    h.manager.cancel(a!.id)
    expect(h.calls[0]!.signal.aborted).toBe(true)
    await flush()
    expect(statuses(h.manager)).toEqual(['a:cancelled', 'b:cancelled', 'c:uploading'])
    expect(h.calls.map((c) => c.file.name)).toEqual(['a', 'c'])
  })

  it('a lost connection fails the file with a sentence and Retry; the queue keeps going', async () => {
    const h = harness({ concurrency: 1 })
    h.manager.add(picked(file('a'), file('b')), null)
    await flush()
    h.calls[0]!.fail(new Error('The connection broke off before “a” was uploaded.'))
    await flush()
    const s = h.manager.snapshot()
    expect(s.jobs[0]!.error).toBe('The connection broke off before “a” was uploaded.')
    expect(s.jobs[0]!.retryable).toBe(true)
    expect(h.calls.map((c) => c.file.name)).toEqual(['a', 'b'])
  })
})

describe('upload manager: a name already there', () => {
  const clash = (c: Call) =>
    c.ok({
      uploaded: [],
      errors: [],
      conflicts: [
        {
          name: c.file.name,
          error: `“${c.file.name}” already exists in Reports.`,
          existing: item(`old-${c.file.name}`, c.file.name),
        },
      ],
    })

  it('holds only that file for the answer; the others keep uploading', async () => {
    const h = harness({ concurrency: 1 })
    h.manager.add(picked(file('a'), file('b')), 'f1')
    await flush()
    clash(h.calls[0]!)
    await flush()
    const s = h.manager.snapshot()
    expect(s.question).toMatchObject({ path: 'a', name: 'a', message: '“a” already exists in Reports.', more: true })
    expect(statuses(h.manager)).toEqual(['a:asking', 'b:uploading'])
    expect(h.calls.map((c) => c.file.name)).toEqual(['a', 'b'])
  })

  it('Replace and Keep both send it again as decided; Cancel leaves it out', async () => {
    const h = harness({ concurrency: 3 })
    h.manager.add(picked(file('a'), file('b'), file('c')), 'f1')
    await flush()
    for (const c of h.calls.slice(0, 3)) clash(c)
    await flush()
    const ask = () => h.manager.snapshot().question!
    h.manager.answer(ask().jobId, { choice: 'replace', all: false })
    h.manager.answer(ask().jobId, { choice: 'keep_both', all: false })
    h.manager.answer(ask().jobId, { choice: 'skip', all: false })
    await flush()
    expect(h.calls.slice(3).map((c) => `${c.file.name}:${c.onConflict}`)).toEqual(['a:replace', 'b:keep_both'])
    h.landedOk(h.calls[3]!, 'replaced')
    h.landedOk(h.calls[4]!, 'kept_both', 'b (2)')
    await flush()
    expect(h.manager.snapshot().jobs.map((j) => [j.name, j.status, j.outcome])).toEqual([
      ['a', 'done', 'replaced'],
      ['b', 'done', 'kept_both'],
      ['c', 'skipped', null],
    ])
    expect(h.manager.snapshot().question).toBeNull()
  })

  it('“apply to all” answers the other clashes of that upload without asking again', async () => {
    const h = harness({ concurrency: 3 })
    h.manager.add(picked(file('a'), file('b')), 'f1')
    await flush()
    clash(h.calls[0]!)
    await flush()
    h.manager.answer(h.manager.snapshot().question!.jobId, { choice: 'keep_both', all: true })
    await flush()
    // a is sent again as answered; b, already on its way, is sent again as answered once it clashes.
    expect(h.calls.map((c) => `${c.file.name}:${c.onConflict}`)).toEqual(['a:fail', 'b:fail', 'a:keep_both'])
    clash(h.calls[1]!)
    await flush()
    expect(h.manager.snapshot().question).toBeNull()
    expect(h.calls.map((c) => `${c.file.name}:${c.onConflict}`)).toEqual([
      'a:fail',
      'b:fail',
      'a:keep_both',
      'b:keep_both',
    ])
  })
})

describe('upload manager: leaving the page', () => {
  it('warns before the tab closes only while something is uploading', async () => {
    const h = harness()
    expect(h.win.addEventListener).not.toHaveBeenCalled()
    h.manager.add(picked(file('a')), null)
    await flush()
    expect(h.listeners.has('beforeunload')).toBe(true)
    const event = { preventDefault: vi.fn(), returnValue: undefined as unknown }
    h.listeners.get('beforeunload')!(event as unknown as Event)
    expect(event.preventDefault).toHaveBeenCalled()
    h.landedOk(h.calls[0]!)
    await flush()
    expect(h.listeners.has('beforeunload')).toBe(false)
  })

  it('Clear removes what is finished from the tray, never what still runs', async () => {
    const h = harness({ concurrency: 1 })
    h.manager.add(picked(file('a'), file('b')), null)
    await flush()
    h.landedOk(h.calls[0]!)
    await flush()
    h.manager.clearFinished()
    expect(statuses(h.manager)).toEqual(['b:uploading'])
  })

  it('each listener hears every change, and stops hearing once unsubscribed', async () => {
    const h = harness()
    const heard = vi.fn()
    const off = h.manager.subscribe(heard)
    h.manager.add(picked(file('a')), null)
    expect(heard).toHaveBeenCalled()
    off()
    heard.mockClear()
    await flush()
    h.landedOk(h.calls[0]!)
    await flush()
    expect(heard).not.toHaveBeenCalled()
  })
})
