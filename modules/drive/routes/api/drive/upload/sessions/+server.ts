import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import {
  DriveError,
  driveJson,
  liveUploadSessions,
  requestActor,
  sessionOwner,
  UPLOAD_PART_BYTES,
  UploadSessionError,
  uploadSessionErrorResponse,
} from '../../../../../seam'

/**
 * Starts a big file's upload in parts (wish 39774b9d; modules/drive/upload-sessions.ts):
 * JSON { folderId, name, size, mime } → { id, partBytes }. A file over
 * Drive's largest (DRIVE_MAX_FILE_BYTES, 5 GB) is refused here with 413 and
 * the sentence, before a byte is sent. Then PUT [id]?offset=… each part, and
 * POST [id]/finish to land it.
 */
export const POST: RequestHandler = async (event) => {
  try {
    return await driveJson(event, async () => {
      const actor = requestActor(event)
      let body: unknown
      try {
        body = await event.request.json()
      } catch {
        throw new DriveError('invalid', 'Send the upload as JSON: folderId, name, size, mime.')
      }
      const b = (body ?? {}) as Record<string, unknown>
      if (typeof b.name !== 'string' || !b.name) throw new DriveError('invalid', 'name: the file’s name.')
      if (typeof b.size !== 'number') throw new DriveError('invalid', 'size: the file’s size in bytes.')
      if (b.folderId !== null && b.folderId !== undefined && typeof b.folderId !== 'string')
        throw new DriveError('invalid', 'folderId: the folder’s id, or null for My drive.')
      const sessions = await liveUploadSessions()
      const { id } = sessions.open(sessionOwner(actor), {
        folderId: (b.folderId as string | null | undefined) || null,
        name: b.name,
        size: b.size,
        mime: typeof b.mime === 'string' && b.mime ? b.mime : null,
      })
      return { id, partBytes: UPLOAD_PART_BYTES }
    })
  } catch (err) {
    if (err instanceof UploadSessionError) return uploadSessionErrorResponse(err)
    throw err
  }
}
