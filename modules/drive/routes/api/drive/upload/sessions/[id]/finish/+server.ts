import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import {
  DriveError,
  driveJson,
  driveService,
  liveUploadSessions,
  ON_CONFLICT,
  requestActor,
  sessionOwner,
  UploadConflictError,
  UploadSessionError,
  uploadSessionErrorResponse,
  type OnConflict,
} from '../../../../../../../seam'

/**
 * Lands a file whose every part arrived: JSON { onConflict } → the same
 * answer as POST /api/drive/upload ({ uploaded, errors, conflicts }). A clash
 * under `fail` keeps the staged file, so the page asks and finishes again with
 * replace or keep_both without sending the file again; once it landed or was
 * refused, the session and its staged bytes go.
 */
export const POST: RequestHandler = async (event) => {
  try {
    return await driveJson(event, async () => {
      const actor = requestActor(event)
      const owner = sessionOwner(actor)
      const id = event.params.id!
      let body: unknown
      try {
        body = await event.request.json()
      } catch {
        throw new DriveError('invalid', 'Send JSON: onConflict.')
      }
      const onConflict = (body as { onConflict?: unknown } | null)?.onConflict
      if (typeof onConflict !== 'string' || !(ON_CONFLICT as readonly string[]).includes(onConflict))
        throw new DriveError(
          'invalid',
          'Say what to do when a file of that name is already there: onConflict replace, keep_both or fail.',
        )
      const sessions = await liveUploadSessions()
      const { meta, staged } = await sessions.finish(owner, id)
      const drive = await driveService()
      try {
        const landed = await drive.upload(actor, meta.folderId, { name: meta.name, staged, mime: meta.mime }, onConflict as OnConflict)
        sessions.close(owner, id)
        return { uploaded: [landed], errors: [], conflicts: [] }
      } catch (err) {
        if (err instanceof UploadConflictError)
          return { uploaded: [], errors: [], conflicts: [{ name: meta.name, error: err.message, existing: err.existing }] }
        sessions.close(owner, id)
        if (err instanceof DriveError && (err.code === 'too_large' || err.code === 'invalid'))
          return { uploaded: [], errors: [err.message], conflicts: [] }
        throw err
      }
    })
  } catch (err) {
    if (err instanceof UploadSessionError) return uploadSessionErrorResponse(err)
    throw err
  }
}
