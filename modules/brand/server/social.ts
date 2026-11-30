import { json } from '@sveltejs/kit'
import { z } from 'zod'
import { getPort } from '$lib/module-host/ports'
import type { DriveSideFilesPort } from '$lib/ports/drive'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { liveCaptionChat, suggestCaptions } from '../social/captions'
import {
  createSocialMediaService,
  type SocialBlobStore,
} from '../social/media'
import { defaultSocialPostStore } from '../social/store'
import { SocialPostError } from '../social/types'
import { defaultBrandStore } from '../store'

/**
 * The live wiring behind the Brand › Social routes and tools: the post library on
 * Postgres, uploaded files content-addressed on disk next to the Drive
 * (<drive dir>/brand-social, like the company logo) with the Drive's upload
 * limit — both through Drive's `drive.side-files` port (plan/phase-module-releases.md §11),
 * looked up at call time, so Brand never reaches into the drive module — and caption
 * suggestions through the gateway on the company's AI provider.
 */

/** Area `brand-social` of Drive's side files; `port_unavailable` without Drive, loud without storage. */
export async function socialMediaFiles(
  port: () => Promise<DriveSideFilesPort> = () => getPort<DriveSideFilesPort>('drive.side-files'),
): Promise<{ blobs: SocialBlobStore; maxUploadBytes: number }> {
  const files = await port()
  return { blobs: files.store('brand-social'), maxUploadBytes: files.maxUploadBytes() }
}

export function liveSocial() {
  const posts = defaultSocialPostStore()
  return {
    posts,
    /** The file side resolves its storage only when a route touches files (fails loud without storage). */
    media: async () => createSocialMediaService({ posts, ...(await socialMediaFiles()) }),
    suggest: (input: Parameters<typeof suggestCaptions>[1]) =>
      suggestCaptions({ posts, brand: defaultBrandStore(), chat: liveCaptionChat }, input),
  }
}

const SOCIAL_STATUS: Record<SocialPostError['code'], number> = {
  not_found: 404,
  invalid: 400,
  unavailable: 503,
  upstream: 502,
}

/**
 * The Social tab's JSON seam in the one error shape: SocialPostError → its
 * status with `{ message, error, agent }` (the tab reads `message` as before,
 * the notice reads `error` + `agent`); a schema failure → 400 naming the
 * field; anything else is a real failure (thrown).
 */
export async function socialJson(
  attempted: string,
  run: () => Promise<unknown>,
): Promise<Response> {
  try {
    const out = await run()
    return out === undefined ? new Response(null, { status: 204 }) : json(out)
  } catch (err) {
    if (err instanceof SocialPostError)
      return json(
        { message: err.message, ...errorReport(err, { attempted, plain: () => err.message }) },
        { status: SOCIAL_STATUS[err.code] },
      )
    if (err instanceof z.ZodError) {
      const issue = err.issues[0]
      const field = issue?.path.join('.')
      const sentence = field ? `${field}: ${issue.message}` : (issue?.message ?? 'Invalid input')
      return json(
        {
          message: sentence,
          ...refusalReport(sentence, {
            attempted,
            cause: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
          }),
        },
        { status: 400 },
      )
    }
    throw err
  }
}
