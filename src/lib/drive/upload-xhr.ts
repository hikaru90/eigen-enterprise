import { m } from '$lib/paraglide/messages.js'
import { driveApiErrorOf, type OnConflict, type UploadResult } from './api'
import {
  RESEND_STATUSES,
  ServerBusyError,
  UploadCancelled,
  UploadConnectionLost,
  type SendFile,
} from './upload-manager'

/**
 * One file to POST /api/drive/upload (multipart: folderId, onConflict, file —
 * the endpoint's contract, as `driveApi.upload`), sent with XMLHttpRequest so
 * the bytes' progress is reported as they go (`upload.onprogress`; fetch has
 * no upload progress). A refusal throws the server's sentence as
 * `DriveApiError`; "not now" (429, 503, …) throws `ServerBusyError` with the
 * server's Retry-After; Cancel (the signal) throws `UploadCancelled`; a
 * connection that broke throws `UploadConnectionLost`. The upload manager
 * sends the last two kinds again.
 */
export const xhrUpload: SendFile = (folderId, file, onConflict: OnConflict, onProgress, signal) =>
  new Promise<UploadResult>((ok, fail) => {
    if (signal.aborted) return fail(new UploadCancelled())
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/drive/upload')
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : file.size)
    xhr.onload = () => {
      let body: unknown
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        body = null
      }
      if (xhr.status >= 200 && xhr.status < 300 && body && typeof body === 'object')
        ok(body as UploadResult)
      else if (xhr.status >= 200 && xhr.status < 300)
        fail(new Error(m.upload_answer_unreadable({ name: file.name })))
      else if (RESEND_STATUSES.has(xhr.status)) {
        const refused = driveApiErrorOf(xhr.status, body)
        fail(
          new ServerBusyError(
            refused.message,
            xhr.status,
            refused.code,
            retryAfterMs(xhr.getResponseHeader('Retry-After')),
          ),
        )
      } else fail(driveApiErrorOf(xhr.status, body))
    }
    xhr.onerror = () => fail(new UploadConnectionLost(m.upload_connection_lost({ name: file.name })))
    xhr.onabort = () => fail(new UploadCancelled())
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    const form = new FormData()
    if (folderId) form.set('folderId', folderId)
    form.set('onConflict', onConflict)
    form.append('file', file)
    xhr.send(form)
  })

/** A Retry-After header in ms: whole seconds, or an HTTP date (RFC 9110 §10.2.3); null when absent or unreadable. */
export function retryAfterMs(header: string | null, now: number = Date.now()): number | null {
  const raw = header?.trim()
  if (!raw) return null
  if (/^\d+$/.test(raw)) return Number(raw) * 1000
  const at = Date.parse(raw)
  return Number.isNaN(at) ? null : Math.max(0, at - now)
}
