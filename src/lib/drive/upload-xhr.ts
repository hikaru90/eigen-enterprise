import { m } from '$lib/paraglide/messages.js'
import { driveApiErrorOf, DriveApiError, type OnConflict, type UploadResult } from './api'
import {
  MAX_RESEND_WAIT_MS,
  RESEND_STATUSES,
  ServerBusyError,
  UploadCancelled,
  UploadConnectionLost,
} from './upload-manager'

/**
 * One file to Drive, sent with XMLHttpRequest so the bytes' progress is
 * reported as they go (`upload.onprogress`; fetch has no upload progress).
 *
 * - Up to `partThreshold` (32 MB) the file goes whole: POST /api/drive/upload
 *   (multipart: folderId, onConflict, file — the endpoint's contract, as
 *   `driveApi.upload`), under its own name (never the folder path a browser
 *   keeps on a picked folder's files: Drive refuses names with “/”).
 * - Bigger (wish 39774b9d: videos, CAD files up to 5 GB) it goes in parts:
 *   a session is opened (refused at once when the file is over Drive's
 *   largest), each part is PUT at its offset, then the session is finished.
 *   A part that breaks off (connection, 408, 5xx) resumes at what the server
 *   has; 429 waits the server's Retry-After and sends the part again. After a
 *   clash the session is kept, so the answer finishes it without sending the
 *   file again.
 *
 * A refusal throws the server's sentence as `DriveApiError`; "not now" (429,
 * 503, …) throws `ServerBusyError` with the server's Retry-After; Cancel (the
 * signal) throws `UploadCancelled`; a connection that broke (or a session the
 * server lost) throws `UploadConnectionLost`. The upload manager sends the
 * last two kinds again.
 */

/** Files above this go up in parts (the server's own part size, `partBytes`, cuts them). */
export const PART_THRESHOLD_BYTES = 32 * 1024 * 1024
/** How often one part is sent again after it broke off, before the file fails with why. */
export const MAX_PART_RESENDS = 8

export type XhrUploadOptions = { partThreshold?: number; waitMs?: (attempt: number) => number }

/** Sessions kept after a clash, per file, so the answer finishes them instead of sending the file again. */
const heldSessions = new WeakMap<File, { id: string; folderId: string | null }>()

export function xhrUpload(
  folderId: string | null,
  file: File,
  onConflict: OnConflict,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
  opts: XhrUploadOptions = {},
): Promise<UploadResult> {
  if (file.size > (opts.partThreshold ?? PART_THRESHOLD_BYTES))
    return uploadInParts(folderId, file, onConflict, onProgress, signal, opts.waitMs ?? ((n) => Math.min(1000 * 2 ** n, 30_000)))
  const form = new FormData()
  if (folderId) form.set('folderId', folderId)
  form.set('onConflict', onConflict)
  // The name given explicitly: without it Chromium sends a picked folder file's relative path ("Trip/a.jpg").
  form.append('file', file, file.name)
  return request<UploadResult>(file, 'POST', '/api/drive/upload', form, signal, (loaded, total) => onProgress(loaded, total ?? file.size))
}

/** One request; resolves the JSON answer of a 2xx, throws as the module comment says otherwise. */
function request<T>(
  file: File,
  method: string,
  url: string,
  body: FormData | Blob | string | null,
  signal: AbortSignal,
  onProgress?: (loaded: number, total: number | null) => void,
): Promise<T> {
  return new Promise<T>((ok, fail) => {
    if (signal.aborted) return fail(new UploadCancelled())
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    if (typeof body === 'string') xhr.setRequestHeader('content-type', 'application/json')
    else if (body instanceof Blob) xhr.setRequestHeader('content-type', 'application/octet-stream')
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : null)
    xhr.onload = () => {
      let parsed: unknown
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        parsed = null
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed && typeof parsed === 'object') ok(parsed as T)
      else if (xhr.status >= 200 && xhr.status < 300) fail(new Error(m.upload_answer_unreadable({ name: file.name })))
      else if (RESEND_STATUSES.has(xhr.status)) {
        const refused = driveApiErrorOf(xhr.status, parsed)
        fail(new ServerBusyError(refused.message, xhr.status, refused.code, retryAfterMs(xhr.getResponseHeader('Retry-After'))))
      } else fail(withReceived(driveApiErrorOf(xhr.status, parsed), parsed))
    }
    xhr.onerror = () => fail(new UploadConnectionLost(m.upload_connection_lost({ name: file.name })))
    xhr.onabort = () => fail(new UploadCancelled())
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(body)
  })
}

/** A session refusal that says how many bytes the server has (409 offset/busy). */
class PartRefused extends DriveApiError {
  constructor(base: DriveApiError, readonly received: number) {
    super(base.message, base.status, base.code, null)
  }
}
function withReceived(err: DriveApiError, body: unknown): DriveApiError {
  const received = (body as { received?: unknown } | null)?.received
  return typeof received === 'number' && err.status === 409 ? new PartRefused(err, received) : err
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((ok, fail) => {
    if (signal.aborted) return fail(new UploadCancelled())
    const t = setTimeout(ok, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(t)
      fail(new UploadCancelled())
    }, { once: true })
  })

async function uploadInParts(
  folderId: string | null,
  file: File,
  onConflict: OnConflict,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
  waitMs: (attempt: number) => number,
): Promise<UploadResult> {
  const base = '/api/drive/upload/sessions'
  const finish = async (id: string) => {
    const out = await request<UploadResult>(file, 'POST', `${base}/${id}/finish`, JSON.stringify({ onConflict }), signal)
    if (out.conflicts.length > 0) heldSessions.set(file, { id, folderId })
    else heldSessions.delete(file)
    return out
  }
  const held = heldSessions.get(file)
  if (held && held.folderId === folderId) {
    try {
      onProgress(file.size, file.size)
      return await finish(held.id)
    } catch (err) {
      // The server let the held session go (idle, restarted): send the file again.
      if (!(err instanceof DriveApiError && err.status === 404)) throw err
      heldSessions.delete(file)
    }
  }
  const opened = await request<{ id: string; partBytes: number }>(
    file,
    'POST',
    base,
    JSON.stringify({ folderId, name: file.name, size: file.size, mime: file.type || null }),
    signal,
  )
  const { id, partBytes } = opened
  const drop = () => {
    void request(file, 'DELETE', `${base}/${id}`, null, new AbortController().signal).catch(() => {})
  }
  let offset = 0
  let resends = 0
  /** A part broke off: ask the server what arrived before sending on. */
  let resync = false
  try {
    while (offset < file.size || resync) {
      try {
        if (resync) {
          // What arrived of the broken part stays on the server: resume there.
          offset = (await request<{ received: number }>(file, 'GET', `${base}/${id}`, null, signal)).received
          resync = false
          continue
        }
        const at = offset
        const r = await request<{ received: number }>(
          file,
          'PUT',
          `${base}/${id}?offset=${at}`,
          file.slice(at, Math.min(at + partBytes, file.size)),
          signal,
          (loaded) => onProgress(Math.min(at + loaded, file.size), file.size),
        )
        offset = r.received
        resends = 0
      } catch (err) {
        if (err instanceof UploadCancelled) throw err
        if (err instanceof PartRefused) {
          offset = err.received
          continue
        }
        if (err instanceof DriveApiError && err.status === 404)
          // The server lost the session (idle too long, restarted): the manager sends the whole file again.
          throw new UploadConnectionLost(err.message)
        if (err instanceof ServerBusyError && err.status === 429) {
          await sleep(Math.min(err.retryAfterMs ?? waitMs(0), MAX_RESEND_WAIT_MS), signal)
          continue
        }
        const brokeOff = err instanceof UploadConnectionLost || err instanceof ServerBusyError
        if (!brokeOff || resends >= MAX_PART_RESENDS) throw err
        await sleep(Math.min(err instanceof ServerBusyError && err.retryAfterMs !== null ? err.retryAfterMs : waitMs(resends), MAX_RESEND_WAIT_MS), signal)
        resends++
        resync = true
      }
    }
    return await finish(id)
  } catch (err) {
    if (err instanceof UploadCancelled) drop()
    throw err
  }
}

/** A Retry-After header in ms: whole seconds, or an HTTP date (RFC 9110 §10.2.3); null when absent or unreadable. */
export function retryAfterMs(header: string | null, now: number = Date.now()): number | null {
  const raw = header?.trim()
  if (!raw) return null
  if (/^\d+$/.test(raw)) return Number(raw) * 1000
  const at = Date.parse(raw)
  return Number.isNaN(at) ? null : Math.max(0, at - now)
}
