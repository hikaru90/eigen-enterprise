import { json } from '@sveltejs/kit'
import { driveService, type Actor } from './index'
import {
  createUploadSessions,
  MAX_UPLOAD_PART_BYTES,
  UPLOAD_PART_BYTES,
  UploadSessionError,
  uploadSessions,
  type UploadSessionErrorCode,
  type UploadSessions,
} from './upload-sessions'

export { MAX_UPLOAD_PART_BYTES, UPLOAD_PART_BYTES, UploadSessionError }

/** Whose session it is: the signed-in person's id (requestActor answers 401 without one). */
export const sessionOwner = (actor: Actor): string => (actor.kind === 'user' ? actor.userId : `agent:${actor.id}`)

/** This process's upload sessions, staging through the live Drive, up to its largest file. */
export async function liveUploadSessions(): Promise<UploadSessions> {
  const drive = await driveService()
  return uploadSessions(() => createUploadSessions({ stage: (s) => drive.stageUpload(s), maxFileBytes: drive.maxUploadBytes }))
}

const STATUS: Record<UploadSessionErrorCode, number> = {
  not_found: 404,
  offset: 409,
  incomplete: 409,
  busy: 409,
  too_large: 413,
  invalid: 400,
}

/** A session refusal as JSON: the sentence, its code and (offset, incomplete, busy) how many bytes the server has. */
export function uploadSessionErrorResponse(err: UploadSessionError): Response {
  return json(
    { error: err.message, code: err.code, ...(err.received === null ? {} : { received: err.received }) },
    { status: STATUS[err.code], headers: { 'cache-control': 'no-store' } },
  )
}
