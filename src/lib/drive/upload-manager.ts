import type { DriveItem, OnConflict, UploadResult } from './api'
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
 *   Cancel aborts it (running) or takes it out of the queue.
 * - A refusal about one file (bad name, too large) fails that file; any other
 *   refusal (no access, server down) also stops the rest of that upload, each
 *   named and retryable.
 * - What landed (files and created folders) is offered as `landed`, keyed by
 *   the folder it landed in, so a listing shows it at once; the listing is
 *   then refreshed through the registered refresher — once when the queue goes
 *   idle (a batch is one refresh), at most every `busyRefreshMs` while it
 *   runs — and what landed before that refresh is dropped from `landed`.
 * - While anything is queued, uploading or asking, closing the tab warns.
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
    super('The upload was cancelled.')
  }
}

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
  refreshError: string | null
}

/** What there is before any upload (and during a server render, which never uploads). */
export const NO_UPLOADS: UploadSnapshot = {
  jobs: [],
  batches: [],
  question: null,
  landed: [],
  summary: { total: 0, done: 0, failed: 0, active: 0, loaded: 0, size: 0 },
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
}

type Job = UploadJob & {
  file: File | null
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
}

export type UploadManager = ReturnType<typeof createUploadManager>

const ACTIVE: ReadonlySet<UploadJobStatus> = new Set(['queued', 'uploading', 'asking'])

export function createUploadManager(deps: UploadManagerDeps) {
  const concurrency = deps.concurrency ?? 3
  const idleRefreshMs = deps.idleRefreshMs ?? 250
  const busyRefreshMs = deps.busyRefreshMs ?? 5000
  let jobs: Job[] = []
  const batches = new Map<string, Batch>()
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

  function changed() {
    cached = null
    const active = isActive()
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
      refreshError = `Couldn’t refresh the list: ${message(err)}`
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
  function pump() {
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
        settle(j, 'failed', `not uploaded: the upload stopped (${why})`)
  }

  async function start(job: Job) {
    const batch = batches.get(job.batchId)!
    const folderId = batch.ids.get(job.dir)
    if (folderId === undefined) throw new Error(`Upload out of order: folder “${job.dir}” isn’t created yet.`)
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
      } else settle(job, 'failed', 'The server answered without saying what happened to this file.')
    } catch (err) {
      if (job.abort !== abort) return
      if (err instanceof UploadCancelled || abort.signal.aborted) settle(job, 'cancelled')
      else if (aboutTheItem(err)) settle(job, 'failed', refusalReason(err, job.file!))
      else {
        settle(job, 'failed', message(err))
        // A connection that broke is about this request; anything the server refused stops the rest.
        if (isServerRefusal(err)) stopBatch(job.batchId, message(err))
      }
    } finally {
      running--
      changed()
      pump()
    }
  }

  async function createFolders(batch: Batch, plan: UploadPlan, folderJobs: Map<string, Job>) {
    const missing = new Map<string, string>()
    for (const dirs of plan.folders) {
      const path = joined(dirs)
      const parent = joined(dirs.slice(0, -1))
      const above = missing.get(parent)
      if (above !== undefined) {
        missing.set(path, above)
        continue
      }
      try {
        const folder = await deps.createFolder(batch.ids.get(parent)!, dirs[dirs.length - 1]!)
        batch.ids.set(path, folder.id)
        batch.folders++
        land(batch.ids.get(parent)!, folder)
      } catch (err) {
        const job = folderJobs.get(path)!
        job.status = 'failed'
        job.error = `Couldn’t create this folder: ${message(err)}`
        // In the tray, a failed folder sits right before what was to go in it.
        const at = jobs.findIndex(
          (j) => j.batchId === batch.id && (j.dir === path || j.dir.startsWith(`${path}/`)),
        )
        jobs.splice(at === -1 ? jobs.length : at, 0, job)
        missing.set(path, `not uploaded: its folder “${path}” couldn’t be created`)
        if (!aboutTheItem(err)) {
          missing.set(path, `not uploaded: the upload stopped (${message(err)})`)
          for (const rest of plan.folders) {
            const p = joined(rest)
            if (!batch.ids.has(p) && !missing.has(p)) missing.set(p, `not uploaded: the upload stopped (${message(err)})`)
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
    /** Adds a plan for `targetId` (null: the top of My drive) and returns at once. */
    add(plan: UploadPlan, targetId: string | null, targetName: string | null = null) {
      if (plan.files.length === 0 && plan.folders.length === 0 && plan.failures.length === 0) return
      const batch: Batch = {
        id: `b${++nextId}`,
        targetId,
        targetName,
        ids: new Map([['', targetId]]),
        ready: plan.folders.length === 0,
        always: null,
        folders: 0,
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
    },
    cancel(jobId: string) {
      const job = jobs.find((j) => j.id === jobId)
      if (!job || !ACTIVE.has(job.status)) return
      job.abort?.abort()
      settle(job, 'cancelled')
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

/** Not a broken connection: the server answered with a refusal (it has a status). */
const isServerRefusal = (err: unknown) =>
  typeof err === 'object' && err !== null && typeof (err as { status?: unknown }).status === 'number'
