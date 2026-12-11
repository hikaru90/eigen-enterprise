import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import {
  DriveError,
  driveJson,
  driveService,
  formatBytes,
  NotMultipartError,
  ON_CONFLICT,
  readBodyWithIdleDeadline,
  readMultipartUpload,
  refuseOversizeBody,
  REQUEST_BODY_IDLE_TIMEOUT_MS,
  requestActor,
  resolveMaxUploadBytes,
  RequestBodyStalledError,
  requestBodyStalledResponse,
  UploadConflictError,
  uploadSlots,
  UploadsBusyError,
  uploadsBusyResponse,
  type ItemView,
  type OnConflict,
  type UploadOutcome,
} from '../../../../seam'

/** What a one-file multipart body carries besides the file: boundaries, part headers, the two fields. */
const MULTIPART_ROOM = 64 * 1024

/**
 * Upload one or more files (multipart: folderId, onConflict, file × n). Each
 * file is checked on its own: the ones that fit land, each refusal comes back
 * as a plain sentence ("“x.zip” is 120 MB; files can be at most 100 MB.").
 * `onConflict` (required, as drive.upload's on_conflict) says what happens
 * when a file of that exact name is already in the folder; under `fail` each
 * clash comes back in `conflicts` with the file that is there, so the page
 * can ask and send that file again with replace or keep_both.
 *
 * The body is streamed (incident 2026-12-03, P1 step 6): each file goes to a
 * staging file on disk as it arrives (hashed as it goes), and is moved into
 * the blob store only once Drive takes it, so memory stays flat whatever the
 * file's size. At most DRIVE_UPLOAD_CONCURRENCY bodies are taken in at once
 * per process (step 7); above that the answer is 429 with Retry-After, before
 * the body is read, and the upload manager sends the file again.
 *
 * A body whose Content-Length is over the upload limit is refused with 413
 * before it is read. The client sends one file per request, so the limit is
 * one file's plus the form's own room. A body that stops sending for 30 s is
 * aborted with 408. The body is read before the first database call, so no
 * pooled connection waits on the upload. Server sentences stay English (the
 * upload tray shows them as sent; translating tool sentences is a follow-up).
 */
export const POST: RequestHandler = async (event) => {
  const slot: { release: (() => void) | null } = { release: null }
  try {
    return await upload(event, slot)
  } catch (err) {
    if (err instanceof RequestBodyStalledError) return requestBodyStalledResponse()
    if (err instanceof UploadsBusyError) return uploadsBusyResponse()
    throw err
  } finally {
    slot.release?.()
  }
}

const upload = (event: Parameters<RequestHandler>[0], slot: { release: (() => void) | null }) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const drive = await driveService()
    // One request carries a file up to the request limit (DRIVE_MAX_UPLOAD_BYTES); bigger ones go up in parts (sessions/).
    const limit = Math.min(drive.maxUploadBytes, resolveMaxUploadBytes(process.env))
    refuseOversizeBody(event.request, limit + MULTIPART_ROOM, limit)
    slot.release = uploadSlots().take()
    if (!slot.release) throw new UploadsBusyError()
    let form: Awaited<ReturnType<typeof readMultipartUpload>>
    try {
      form = await readBodyWithIdleDeadline(
        event.request,
        (r) => readMultipartUpload(r, { maxFileBytes: limit, stage: (s) => drive.stageUpload(s) }),
        { idleMs: REQUEST_BODY_IDLE_TIMEOUT_MS },
      )
    } catch (err) {
      if (err instanceof NotMultipartError) throw new DriveError('invalid', 'Send the files as a multipart form.')
      throw err
    }
    const discardRest = () => Promise.all(form.files.map((f) => f.staged.discard()))
    const folderId = form.fields.get('folderId') || null
    const onConflict = form.fields.get('onConflict')
    if (!(ON_CONFLICT as readonly string[]).includes(onConflict ?? '')) {
      await discardRest()
      throw new DriveError(
        'invalid',
        'Say what to do when a file of that name is already there: onConflict replace, keep_both or fail.',
      )
    }
    if (form.files.length === 0) throw new DriveError('invalid', 'Choose at least one file.')
    const uploaded: Array<ItemView & { outcome: UploadOutcome }> = []
    const errors: string[] = []
    const conflicts: Array<{ name: string; error: string; existing: ItemView }> = []
    try {
      for (const file of form.files) {
        if (file.truncated) {
          await file.staged.discard()
          errors.push(
            `“${file.name}” is more than ${formatBytes(limit)}; files can be at most ${formatBytes(limit)} in one request.`,
          )
          continue
        }
        try {
          uploaded.push(
            await drive.upload(actor, folderId, { name: file.name, staged: file.staged, mime: file.mime }, onConflict as OnConflict),
          )
        } catch (err) {
          // Access refusals stop the whole request (fail closed); size/name problems and clashes are per file.
          if (err instanceof UploadConflictError)
            conflicts.push({ name: file.name, error: err.message, existing: err.existing })
          else if (err instanceof DriveError && (err.code === 'too_large' || err.code === 'invalid'))
            errors.push(err.message)
          else throw err
        }
      }
    } finally {
      // drive.upload commits or discards each file it was given; what a refusal skipped is discarded here.
      await discardRest()
    }
    return { uploaded, errors, conflicts }
  })
