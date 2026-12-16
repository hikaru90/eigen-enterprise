import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import {
  readBodyWithIdleDeadline,
  RequestBodyStalledError,
  requestBodyStalledResponse,
} from '$lib/server/http/body-deadline'
import { MAX_AVATAR_BYTES, prepareAvatar } from '$lib/server/profile/avatar'
import { getProfile, saveAvatar } from '$lib/server/profile/service'
import { refusalReport } from '$lib/server/errors/report'

/** A refused picture: the sentence for the person + the agent half. */
function refuse(sentence: string, status: number, input?: unknown) {
  return json(
    refusalReport(sentence, {
      attempted: 'Uploading your profile picture (POST /api/profile/avatar)',
      ...(input !== undefined ? { input } : {}),
      nextSteps: [
        'POST /api/profile/avatar refused the picture before storing it; prepareAvatar (src/lib/server/profile/avatar.ts) checks type (PNG, JPEG or WebP, matching the bytes), size and the square 64–512 px shape, then converts to WebP.',
      ],
    }),
    { status },
  )
}

/**
 * POST the profile picture: the raw bytes of the square picture the browser
 * cropped (Content-Type: image/png, image/jpeg or image/webp). Checked (type,
 * size, square 64–512 px), converted to WebP, stored content-addressed, and
 * the account's image points at /api/people/avatar/<sha256>.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user || locals.apiKeyAuth) return refuse('You must be signed in.', 401)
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
  const prepared = await prepareAvatar(bytes, request.headers.get('content-type'))
  if (!prepared.ok) {
    return refuse(prepared.error, prepared.status, {
      contentType: request.headers.get('content-type'),
      bytes: bytes.length,
    })
  }
  await saveAvatar(locals.user.id, prepared.webp)
  return json({ profile: await getProfile(locals.user.id) })
}
