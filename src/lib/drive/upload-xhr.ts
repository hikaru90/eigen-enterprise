import { driveApiErrorOf, type OnConflict, type UploadResult } from './api'
import { UploadCancelled, type SendFile } from './upload-manager'

/**
 * One file to POST /api/drive/upload (multipart: folderId, onConflict, file —
 * the endpoint's contract, as `driveApi.upload`), sent with XMLHttpRequest so
 * the bytes' progress is reported as they go (`upload.onprogress`; fetch has
 * no upload progress). A refusal throws the server's sentence as
 * `DriveApiError`; Cancel (the signal) throws `UploadCancelled`; a connection
 * that broke says so.
 */
export const xhrUpload: SendFile = (folderId, file, onConflict: OnConflict, onProgress, signal) =>
  new Promise<UploadResult>((ok, fail) => {
    if (signal.aborted) return fail(new UploadCancelled())
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/drive/upload')
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : file.size)
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        body = null
      }
      if (xhr.status >= 200 && xhr.status < 300 && body && typeof body === 'object')
        ok(body as UploadResult)
      else if (xhr.status >= 200 && xhr.status < 300)
        fail(new Error(`The server’s answer to uploading “${file.name}” wasn’t readable.`))
      else fail(driveApiErrorOf(xhr.status, body))
    }
    xhr.onerror = () =>
      fail(new Error(`The connection broke off before “${file.name}” was uploaded.`))
    xhr.onabort = () => fail(new UploadCancelled())
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    const form = new FormData()
    if (folderId) form.set('folderId', folderId)
    form.set('onConflict', onConflict)
    form.append('file', file)
    xhr.send(form)
  })
