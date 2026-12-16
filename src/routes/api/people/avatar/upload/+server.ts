import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import {
  readBodyWithIdleDeadline,
  RequestBodyStalledError,
  requestBodyStalledResponse,
} from '$lib/server/http/body-deadline'
import { avatarUrl } from '$lib/profile/profile'
import { requireCapability } from '$lib/server/auth/require-capability'
import { refusalReport } from '$lib/server/errors/report'
import { avatarBlobs, MAX_AVATAR_BYTES, stageCoworkerAvatar } from '$lib/server/profile/avatar'

const REASON = 'Only the owner or an admin can upload AI co-worker avatars.'

/** A refused picture: the sentence for the person + the agent half. */
function refuse(sentence: string, status: number, input?: unknown) {
  return json(
    refusalReport(sentence, {
      attempted: 'Uploading an AI co-worker avatar (POST /api/people/avatar/upload)',
      ...(input !== undefined ? { input } : {}),
      nextSteps: [
        'POST /api/people/avatar/upload refused the picture before storing it; stageCoworkerAvatar / prepareAvatar (src/lib/server/profile/avatar.ts) check type (PNG, JPEG or WebP), size and the square 64–512 px shape, then convert to WebP.',
      ],
    }),
    { status },
  )
}

/**
 * POST a custom AI co-worker avatar: raw bytes of a square picture (64–512 px,
 * Content-Type: image/png, image/jpeg or image/webp; stored as WebP). Admin-only (coworkers.manage). A thin client of
 * stageCoworkerAvatar (the coworkers.avatar_upload tool uses the same), returns
 * { sha256, image: avatarUrl(sha256) }. No user row changes until saved via
 * coworkers.create or coworkers.update.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user || locals.apiKeyAuth) return refuse('You must be signed in.', 401)
  await requireCapability(locals, 'coworkers.manage', REASON)
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_AVATAR_BYTES) {
    return refuse(`The picture is too large (at most ${MAX_AVATAR_BYTES / 1024} KB).`, 413, {
      contentLength: declared,
    })
  }
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await readBodyWithIdleDeadline(request, (r) => r.arrayBuffer()))
  } catch (err) {
    if (err instanceof RequestBodyStalledError) return requestBodyStalledResponse()
    throw err
  }
  const staged = await stageCoworkerAvatar(bytes, request.headers.get('content-type'), avatarBlobs())
  if (!staged.ok) {
    return refuse(staged.error, staged.status, {
      contentType: request.headers.get('content-type'),
      bytes: bytes.length,
    })
  }
  return json({ sha256: staged.sha256, image: avatarUrl(staged.sha256) })
}
