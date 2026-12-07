import { m } from '$lib/paraglide/messages.js'
import { DriveApiError, type DriveItem, type OnConflict, type UploadResult } from './api'
import {
  aboutTheItem,
  joined,
  message,
  refusalReason,
  type ConflictDecision,
  type UploadConflict,
  type UploadPlan,
} from './upload'

/**
 * Drive's uploads, run in the background (owner, 2026-12-03: "locking the UI
 * while a file uploads is absolutely terrible"). A plan is added and the call
 * returns at once; its folders are recreated (parents first), then its files
 * join one queue shared by every upload, `concurrency` at a time, each file in
 * its own request with per-byte progress. Nothing in the page waits on it.
 *
 * - A file whose name is already in its folder is held on its own until the
 *   person answers (`question` / `answer`); the rest keep going. “Apply to
 *   all” answers that upload's other clashes the same way.
 * - Every file that doesn't land says why (`error`); Retry sends it again,
 *   Cancel aborts it (running) or takes it out of the queue. Cancel all does
 *   that for every file, stops creating folders and ends the reading of
 *   dropped folders (`addDropped`); what already landed stays.
 * - "Not now" from the server (429 with Retry-After when every upload slot is
 *   taken, 503 overloaded, 502/504, 408 a stalled body) or a broken
 *   connection is not a refusal: the file goes back to its place in the queue
 *   and nothing new starts until the wait is over (the server's Retry-After,
 *   else a growing wait). A big folder queues instead of failing (incident
 *   2026-12-03). 429 is waited out as often as it comes; the rest are sent
 *   again up to `maxResends` times, then that file fails with why.
 * - A refusal about one file (bad name, too large, a server error) fails that
 *   file; only a refusal about the whole upload (signed out, no access, the
 *   folder is gone) also stops the rest of it, each named and retryable.
 * - What landed (files and created folders) is offered as `landed`, keyed by
 *   the folder it landed in, so a listing shows it at once; the listing is
 *   then refreshed through the registered refresher — once when the queue goes
 *   idle (a batch is one refresh), at most every `busyRefreshMs` while it
 *   runs — and what landed before that refresh is dropped from `landed`.
 * - While anything is being prepared, queued, uploading or asking, closing the tab warns.
 *
 * Plain TypeScript on purpose: Drive's pages are separate island bundles
 * (each its own Svelte), so one manager is kept on `globalThis` (see
 * `drive-uploads.ts`) and every page subscribes to it; it outlives the page
 * that started an upload.
 */

export type SendFile = (
  folderId: string | null,
  file: File,
  onConflict: OnConflict,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
) => Promise<UploadResult>

/** Thrown by a `SendFile` whose request was aborted (Cancel). */
export class UploadCancelled extends Error {
  constructor() {
    super(m.upload_cancelled())
  }
}

/** Thrown by a `SendFile` whose connection broke before the server answered: the file is sent again. */
export class UploadConnectionLost extends Error {}

/**
 * The server said "not now" (one of RESEND_STATUSES), with how long to wait
 * when it said (Retry-After); `SendFile` throws it so the file is sent again.
 */
export class ServerBusyError extends DriveApiError {
  constructor(
    message: string,
    status: number,
    code: string | null,
    readonly retryAfterMs: number | null,
  ) {
    super(message, status, code, null)
  }
}

/** "Not now": every upload slot taken (429), overloaded (503), a gateway gave up (502, 504), the body stalled (408). */
export const RESEND_STATUSES: ReadonlySet<number> = new Set([408, 429, 502, 503, 504])
/** The longest a "not now" is waited out at once, whatever Retry-After says. */
export const MAX_RESEND_WAIT_MS = 60_000

export type UploadJobStatus =
  | 'queued'
  | 'uploading'
  | 'asking'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'skipped'

export type UploadJob = {
  id: string
  batchId: string
  /** Where it sits in the upload ("Trip/day 1/a.jpg"); a folder that failed is a job too. */
  path: string
  name: string
  kind: 'file' | 'folder'
  size: number
  loaded: number
  status: UploadJobStatus
  error: string | null
  retryable: boolean
  outcome: 'created' | 'replaced' | 'kept_both' | null
}
export type LandedItem = { folderId: string | null; item: DriveItem }
export type UploadBatchView = { id: string; targetName: string | null; settled: boolean; folders: number }
export type UploadQuestion = UploadConflict & { jobId: string }
export type UploadSummary = {
  total: number
  done: number
  failed: number
  /** Queued, uploading or asking. */
  active: number
  loaded: number
  size: number
}
export type UploadSnapshot = {
  jobs: readonly UploadJob[]
  batches: readonly UploadBatchView[]
  question: UploadQuestion | null
  landed: readonly LandedItem[]
  summary: UploadSummary
  /** Uploads not sending yet: dropped folders still being read, or folders still being created. */
  preparing: number
  refreshError: string | null
}

/** What there is before any upload (and during a server render, which never uploads). */
export const NO_UPLOADS: UploadSnapshot = {
  jobs: [],
  batches: [],
  question: null,
  landed: [],
  summary: { total: 0, done: 0, failed: 0, active: 0, loaded: 0, size: 0 },
  preparing: 0,
  refreshError: null,
}

type Win = Pick<Window, 'addEventListener' | 'removeEventListener'>
export type UploadManagerDeps = {
  send: SendFile
  createFolder: (parentId: string | null, name: string) => Promise<DriveItem>
  concurrency?: number
  /** After the queue goes idle, wait this long before refreshing (gathers stragglers). */
  idleRefreshMs?: number
  /** While the queue runs, refresh at most this often. */
  busyRefreshMs?: number
  /** Where the leave-page warning goes (null: nowhere, e.g. tests). */
  win: Win | null
  /** How often a file is sent again after a "not now" other than 429, or a broken connection (429 has no limit). */
  maxResends?: number
  /** The wait before the n-th resend (0-based) when the server named none. */
  resendDelayMs?: (n: number) => number
}

type Job = UploadJob & {
  file: File | null
  /** Resends after a "not now" other than 429 (capped by maxResends), and every wait so far (the growing wait's step). */
  resends: number
  waits: number
  /** The folder path it goes in ('' = the upload's target). */
  dir: string
  mode: OnConflict
  abort: AbortController | null
  existing: DriveItem | null
  clashMessage: string | null
}
type Batch = {
  id: string
  targetId: string | null
  targetName: string | null
  ids: Map<string, string | null>
  ready: boolean
  always: ConflictDecision['choice'] | null
  folders: number
  /** Aborted by Cancel all: no more of its folders are created. */
  stop: AbortController
}

export type UploadManager = ReturnType<typeof createUploadManager>

const ACTIVE: ReadonlySet<UploadJobStatus> = new Set(['queued', 'uploading', 'asking'])

export function createUploadManager(deps: UploadManagerDeps) {
  const concurrency = deps.concurrency ?? 3
  const idleRefreshMs = deps.idleRefreshMs ?? 250
  const busyRefreshMs = deps.busyRefreshMs ?? 5000
  const maxResends = deps.maxResends ?? 5
  const resendDelayMs = deps.resendDelayMs ?? ((n: number) => Math.min(1000 * 2 ** n, 30_000))
  /** Nothing new starts before this (a "not now" is being waited out). */
  let holdUntil = 0
  let held = false
  let holdTimer: ReturnType<typeof setTimeout> | null = null
  let jobs: Job[] = []
  const batches = new Map<string, Batch>()
  /** Drops whose folders are still being read. */
  const reading = new Set<AbortController>()
  let landed: Array<LandedItem & { seq: number }> = []
  let seq = 0
  let nextId = 0
  let running = 0
  let refreshError: string | null = null
  let refresher: (() => Promise<void>) | null = null
  let dirty = false
  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  let warning = false
  const listeners = new Set<() => void>()
  let cached: UploadSnapshot | null = null

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault()
    // Older browsers show the warning only for a set returnValue.
    event.returnValue = ''
  }

  const isActive = () => jobs.some((j) => ACTIVE.has(j.status))
  const isBusy = () => jobs.some((j) => j.status === 'queued' || j.status === 'uploading')

  const preparing = () =>
    reading.size + [...batches.values()].filter((b) => !b.ready && !b.stop.signal.aborted).length

  function changed() {
    cached = null
    const active = isActive() || preparing() > 0
    if (active !== warning && deps.win) {
      if (active) deps.win.addEventListener('beforeunload', onBeforeUnload)
      else deps.win.removeEventListener('beforeunload', onBeforeUnload)
    }
    warning = active
    for (const l of [...listeners]) l()
  }

  function snapshot(): UploadSnapshot {
    if (cached) return cached
    const view = jobs.map(
      (j): UploadJob => ({
        id: j.id,
        batchId: j.batchId,
        path: j.path,
        name: j.name,
        kind: j.kind,
        size: j.size,
        loaded: j.loaded,
        status: j.status,
        error: j.error,
        retryable: j.retryable,
        outcome: j.outcome,
      }),
    )
    const asking = jobs.find((j) => j.status === 'asking')
    const files = jobs.filter((j) => j.kind === 'file')
    cached = {
      jobs: view,
      batches: [...batches.values()].map((b) => ({
        id: b.id,
        targetName: b.targetName,
        folders: b.folders,
        settled: b.ready && !jobs.some((j) => j.batchId === b.id && ACTIVE.has(j.status)),
      })),
      question: asking
        ? {
            jobId: asking.id,
            path: asking.path,
            name: asking.name,
            message: asking.clashMessage ?? '',
            existing: asking.existing!,
            more: jobs.some((j) => j !== asking && j.batchId === asking.batchId && ACTIVE.has(j.status)),
          }
        : null,
      landed: landed.map(({ folderId, item }) => ({ folderId, item })),
      summary: {
        total: files.length,
        done: files.filter((j) => j.status === 'done').length,
        failed: jobs.filter((j) => j.status === 'failed').length,
        active: jobs.filter((j) => ACTIVE.has(j.status)).length,
        loaded: files.reduce((n, j) => n + (j.status === 'done' ? j.size : j.loaded), 0),
        size: files.reduce((n, j) => n + j.size, 0),
      },
      preparing: preparing(),
      refreshError,
    }
    return cached
  }

  // ── refreshing the listing ──
  function armRefresh() {
    if (!dirty) return
    if (!isBusy()) {
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => void runRefresh(), idleRefreshMs)
    } else if (!refreshTimer) {
      refreshTimer = setTimeout(() => void runRefresh(), busyRefreshMs)
    }
  }
  async function runRefresh() {
    refreshTimer = null
    if (!dirty) return
    dirty = false
    const upTo = seq
    try {
      if (refresher) await refresher()
      refreshError = null
    } catch (err) {
      refreshError = m.upload_refresh_failed({ why: message(err) })
    }
    // No page to refresh: the next Drive page loads fresh anyway.
    landed = landed.filter((l) => l.seq > upTo)
    changed()
    armRefresh()
  }
  function land(folderId: string | null, item: DriveItem) {
    landed.push({ folderId, item, seq: ++seq })
    dirty = true
  }

  // ── the queue ──
  /** Nothing new starts for `ms` (even 0 waits for the next turn of the event loop: never a tight resend loop). */
  function hold(ms: number) {
    holdUntil = Math.max(holdUntil, Date.now() + ms)
    held = true
  }
  function pump() {
    if (held) {
      if (!holdTimer)
        holdTimer = setTimeout(() => {
          holdTimer = null
          if (Date.now() >= holdUntil) held = false
          pump()
        }, Math.max(0, holdUntil - Date.now()))
      armRefresh()
      return
    }
    while (running < concurrency) {
      const next = jobs.find(
        (j) => j.status === 'queued' && batches.get(j.batchId)!.ready,
      )
      if (!next) break
      void start(next)
    }
    armRefresh()
  }

  function settle(job: Job, status: UploadJobStatus, error: string | null = null) {
    job.status = status
    job.error = error
    job.abort = null
  }

  /** A refusal not about one file: the rest of that upload is not sent. */
  function stopBatch(batchId: string, why: string) {
    for (const j of jobs)
      if (j.batchId === batchId && j.status === 'queued')
        settle(j, 'failed', m.upload_not_uploaded_stopped({ why }))
  }

  /** How long to wait before sending `job` again after `err`, or null when `err` is a refusal (or resends ran out). */
  function resendAfter(err: unknown, job: Pick<Job, 'resends' | 'waits'>): number | null {
    const busy = err instanceof DriveApiError && RESEND_STATUSES.has(err.status)
    if (!busy && !(err instanceof UploadConnectionLost)) return null
    const unlimited = busy && err.status === 429
    if (!unlimited && job.resends >= maxResends) return null
    const asked = err instanceof ServerBusyError ? err.retryAfterMs : null
    return Math.min(asked ?? resendDelayMs(job.waits), MAX_RESEND_WAIT_MS)
  }

  async function start(job: Job) {
    const batch = batches.get(job.batchId)!
    const folderId = batch.ids.get(job.dir)
    if (folderId === undefined) {
      // Its folder was never created (it failed, or Retry on a file whose folder failed): this file
      // fails again, named — never left queued, where pump() would pick it forever and freeze the tab.
      settle(job, 'failed', m.upload_not_uploaded_folder({ path: job.dir }))
      changed()
      return
    }
    running++
    job.status = 'uploading'
    job.loaded = 0
    job.error = null
    const abort = new AbortController()
    job.abort = abort
    const mode: OnConflict =
      job.mode !== 'fail' ? job.mode : batch.always === 'replace' || batch.always === 'keep_both' ? batch.always : 'fail'
    changed()
    try {
      const out = await deps.send(
        folderId,
        job.file!,
        mode,
        (loaded) => {
          if (job.abort !== abort) return
          job.loaded = Math.min(loaded, job.size)
          changed()
        },
        abort.signal,
      )
      if (job.status !== 'uploading' || job.abort !== abort) return
      const first = out.uploaded[0]
      const clash = out.conflicts[0]
      if (first) {
        job.outcome = first.outcome
        job.loaded = job.size
        settle(job, 'done')
        const { outcome: _outcome, ...item } = first
        land(folderId, item)
      } else if (out.errors[0]) settle(job, 'failed', out.errors.join(' '))
      else if (clash) {
        if (batch.always === 'skip') settle(job, 'skipped')
        else if (batch.always) {
          // “Apply to all” was answered after this file went up: send it again as answered.
          job.mode = batch.always
          job.status = 'queued'
          job.abort = null
        } else {
          job.status = 'asking'
          job.abort = null
          job.existing = clash.existing
          job.clashMessage = clash.error
        }
      } else settle(job, 'failed', m.upload_no_answer())
    } catch (err) {
      if (job.abort !== abort) return
      const later = err instanceof UploadCancelled || abort.signal.aborted ? null : resendAfter(err, job)
      if (err instanceof UploadCancelled || abort.signal.aborted) settle(job, 'cancelled')
      else if (later !== null) {
        // Back to its place in the queue; nothing new starts until the wait is over.
        if (!(err instanceof DriveApiError && err.status === 429)) job.resends++
        job.waits++
        job.status = 'queued'
        job.loaded = 0
        job.abort = null
        hold(later)
      } else if (aboutTheItem(err)) settle(job, 'failed', refusalReason(err, job.file!))
      else {
        settle(job, 'failed', message(err))
        // Only a refusal about the whole upload (signed out, no access, folder gone) stops the rest.
        if (stopsTheUpload(err)) stopBatch(job.batchId, message(err))
      }
    } finally {
      running--
      changed()
      pump()
    }
  }

  /** Runs `fn`, waiting out a "not now" (as files do) before trying again; aborting `signal` ends the wait and throws. */
  async function withResends<T>(fn: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const tries = { resends: 0, waits: 0 }
    for (;;) {
      try {
        return await fn()
      } catch (err) {
        signal.throwIfAborted()
        const later = resendAfter(err, tries)
        if (later === null) throw err
        if (!(err instanceof DriveApiError && err.status === 429)) tries.resends++
        tries.waits++
        await new Promise<void>((done) => {
          const end = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', end)
            done()
          }
          const timer = setTimeout(end, later)
          signal.addEventListener('abort', end)
        })
        signal.throwIfAborted()
      }
    }
  }

  async function createFolders(batch: Batch, plan: UploadPlan, folderJobs: Map<string, Job>) {
    const missing = new Map<string, string>()
    const stopped = batch.stop.signal
    for (const dirs of plan.folders) {
      if (stopped.aborted) break
      const path = joined(dirs)
      const parent = joined(dirs.slice(0, -1))
      const above = missing.get(parent)
      if (above !== undefined) {
        missing.set(path, above)
        continue
      }
      try {
        const folder = await withResends(
          () => deps.createFolder(batch.ids.get(parent)!, dirs[dirs.length - 1]!),
          stopped,
        )
        batch.ids.set(path, folder.id)
        batch.folders++
        land(batch.ids.get(parent)!, folder)
      } catch (err) {
        // Cancel all already settled this upload's files.
        if (stopped.aborted) break
        const job = folderJobs.get(path)!
        job.status = 'failed'
        job.error = m.upload_folder_failed({ why: message(err) })
        // In the tray, a failed folder sits right before what was to go in it.
        const at = jobs.findIndex(
          (j) => j.batchId === batch.id && (j.dir === path || j.dir.startsWith(`${path}/`)),
        )
        jobs.splice(at === -1 ? jobs.length : at, 0, job)
        missing.set(path, m.upload_not_uploaded_folder({ path }))
        if (stopsTheUpload(err)) {
          const why = m.upload_not_uploaded_stopped({ why: message(err) })
          missing.set(path, why)
          for (const rest of plan.folders) {
            const p = joined(rest)
            if (!batch.ids.has(p) && !missing.has(p)) missing.set(p, why)
          }
        }
      }
    }
    for (const job of jobs)
      if (job.batchId === batch.id && job.status === 'queued') {
        const gone = missing.get(job.dir)
        if (gone !== undefined) settle(job, 'failed', gone)
      }
    batch.ready = true
    changed()
    pump()
  }

  /** Adds a plan for `targetId` (null: the top of My drive) and returns at once. */
  function add(plan: UploadPlan, targetId: string | null, targetName: string | null = null) {
    if (plan.files.length === 0 && plan.folders.length === 0 && plan.failures.length === 0) return
    const batch: Batch = {
      id: `b${++nextId}`,
      targetId,
      targetName,
      ids: new Map([['', targetId]]),
      ready: plan.folders.length === 0,
      always: null,
      folders: 0,
      stop: new AbortController(),
    }
    batches.set(batch.id, batch)
    const job = (path: string, name: string, kind: 'file' | 'folder', file: File | null, dir: string): Job => ({
      id: `j${++nextId}`,
      batchId: batch.id,
      path,
      name,
      kind,
      size: file?.size ?? 0,
      loaded: 0,
      status: 'queued',
      error: null,
      retryable: kind === 'file' && file !== null,
      outcome: null,
      file,
      resends: 0,
      waits: 0,
      dir,
      mode: 'fail',
      abort: null,
      existing: null,
      clashMessage: null,
    })
    for (const f of plan.failures) {
      const j = job(f.path, f.path.split('/').pop() ?? f.path, 'file', null, '')
      j.status = 'failed'
      j.error = f.reason
      jobs.push(j)
    }
    for (const e of plan.files) jobs.push(job(joined(e.dirs, e.file.name), e.file.name, 'file', e.file, joined(e.dirs)))
    changed()
    if (batch.ready) pump()
    else {
      const folderJobs = new Map(
        plan.folders.map((d) => [joined(d), job(joined(d), d[d.length - 1]!, 'folder', null, joined(d.slice(0, -1)))]),
      )
      void createFolders(batch, plan, folderJobs)
    }
  }

  return {
    snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** The page that refreshes its listing now (the newest mounted wins); returns how to step down. */
    setRefresher(fn: () => Promise<void>): () => void {
      refresher = fn
      return () => {
        if (refresher === fn) refresher = null
      }
    },
    add,
    /**
     * Adds what `read` finds in a drop (walking its folders can take a while; Cancel all ends it).
     * Rejects when the drop can't be read; resolves without adding anything when it was cancelled.
     */
    async addDropped(
      read: (signal: AbortSignal) => Promise<UploadPlan>,
      targetId: string | null,
      targetName: string | null = null,
    ): Promise<void> {
      const stop = new AbortController()
      reading.add(stop)
      changed()
      try {
        const plan = await read(stop.signal)
        if (!stop.signal.aborted) add(plan, targetId, targetName)
      } catch (err) {
        if (!stop.signal.aborted) throw err
      } finally {
        reading.delete(stop)
        changed()
      }
    },
    cancel(jobId: string) {
      const job = jobs.find((j) => j.id === jobId)
      if (!job || !ACTIVE.has(job.status)) return
      job.abort?.abort()
      settle(job, 'cancelled')
      changed()
      pump()
    },
    /**
     * Stops every upload of this tab: files running, queued or asking, folders still to be created and
     * drops still being read. Files and folders that landed stay.
     */
    cancelAll() {
      for (const r of reading) r.abort()
      reading.clear()
      for (const batch of batches.values()) {
        if (batch.ready) continue
        batch.stop.abort()
        // Their folder won't exist, so there is nothing Retry could send them into.
        for (const j of jobs) if (j.batchId === batch.id && !batch.ids.has(j.dir)) j.retryable = false
      }
      for (const job of jobs) {
        if (!ACTIVE.has(job.status)) continue
        job.abort?.abort()
        settle(job, 'cancelled')
      }
      changed()
      pump()
    },
    retry(jobId: string) {
      const job = jobs.find((j) => j.id === jobId)
      if (!job || !job.retryable || (job.status !== 'failed' && job.status !== 'cancelled')) return
      job.status = 'queued'
      job.error = null
      job.loaded = 0
      job.mode = 'fail'
      job.resends = 0
      job.waits = 0
      changed()
      pump()
    },
    /** The person's answer to the clash on `jobId`. */
    answer(jobId: string, decision: ConflictDecision) {
      const job = jobs.find((j) => j.id === jobId)
      if (!job || job.status !== 'asking') return
      const batch = batches.get(job.batchId)!
      const apply = (j: Job, choice: ConflictDecision['choice']) => {
        j.existing = null
        j.clashMessage = null
        if (choice === 'skip') settle(j, 'skipped')
        else {
          j.mode = choice
          j.status = 'queued'
        }
      }
      apply(job, decision.choice)
      if (decision.all) {
        batch.always = decision.choice
        for (const j of jobs) if (j.batchId === batch.id && j.status === 'asking') apply(j, decision.choice)
      }
      changed()
      pump()
    },
    /** Takes what is finished out of the tray (what still runs stays). */
    clearFinished() {
      jobs = jobs.filter((j) => ACTIVE.has(j.status))
      for (const [id, b] of batches)
        if (b.ready && !jobs.some((j) => j.batchId === id)) batches.delete(id)
      refreshError = null
      changed()
    },
  }
}

/** A refusal about the whole upload, not one file: signed out (401), no access (403), the folder is gone (404). */
const stopsTheUpload = (err: unknown) =>
  err instanceof DriveApiError && (err.status === 401 || err.status === 403 || err.status === 404)
