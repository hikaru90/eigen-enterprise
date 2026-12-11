import type {
  CreateGraphicPostInput,
  SocialNetwork,
  SocialPost,
  UpdatePostInput,
} from '../../../social/types'
import { shownErrorOf } from '$lib/errors/agent-report'
import { m } from '$lib/paraglide/messages.js'
import { BrandRequestError } from '../brand-errors'

/**
 * The Social tab's calls onto /api/brand/social. Every failure becomes a
 * BrandRequestError carrying the server's plain sentence (the tab shows it as
 * it is) and its agent report.
 */

export type CaptionSuggestions = {
  postId: string
  locale: string | null
  voice: boolean
  captions: Partial<Record<SocialNetwork, string[]>>
}

export type SocialApi = {
  createGraphic(input: CreateGraphicPostInput): Promise<SocialPost>
  upload(form: FormData): Promise<SocialPost>
  update(postId: string, patch: Omit<UpdatePostInput, 'postId'>): Promise<SocialPost>
  remove(postId: string): Promise<void>
  /** An uploaded post's files, edited afterwards (owner wish 61a2ab4a). */
  addMedia(postId: string, files: readonly File[]): Promise<SocialPost>
  replaceMedia(postId: string, mediaId: string, file: File): Promise<SocialPost>
  removeMedia(postId: string, mediaId: string): Promise<SocialPost>
  reorderMedia(postId: string, mediaIds: string[]): Promise<SocialPost>
  suggestCaptions(
    postId: string,
    body: { networks?: SocialNetwork[]; locale?: string; brief?: string },
  ): Promise<CaptionSuggestions>
}

async function read<T>(res: Response): Promise<T> {
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T
  let message: string = m.brand_social_request_failed({ status: res.status })
  let body: unknown = null
  try {
    body = await res.json()
    const said = (body as { message?: unknown } | null)?.message
    if (typeof said === 'string' && said) message = said
  } catch {
    // The status sentence above stands when the body is not JSON.
  }
  throw new BrandRequestError({ error: message, agent: shownErrorOf(body)?.agent ?? null })
}

function filesForm(files: readonly File[]): FormData {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  return form
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

export function socialApi(f: typeof fetch = fetch): SocialApi {
  return {
    createGraphic: async (input) =>
      read(await f('/api/brand/social/posts', jsonInit('POST', input))),
    upload: async (form) =>
      read(await f('/api/brand/social/posts', { method: 'POST', body: form })),
    update: async (postId, patch) =>
      read(await f(`/api/brand/social/posts/${postId}`, jsonInit('PATCH', patch))),
    remove: async (postId) =>
      read(await f(`/api/brand/social/posts/${postId}`, { method: 'DELETE' })),
    addMedia: async (postId, files) =>
      read(await f(`/api/brand/social/posts/${postId}/media`, { method: 'POST', body: filesForm(files) })),
    replaceMedia: async (postId, mediaId, file) =>
      read(await f(`/api/brand/social/posts/${postId}/media/${mediaId}`, { method: 'PUT', body: filesForm([file]) })),
    removeMedia: async (postId, mediaId) =>
      read(await f(`/api/brand/social/posts/${postId}/media/${mediaId}`, { method: 'DELETE' })),
    reorderMedia: async (postId, mediaIds) =>
      read(await f(`/api/brand/social/posts/${postId}/media`, jsonInit('PUT', { mediaIds }))),
    suggestCaptions: async (postId, body) =>
      read(await f(`/api/brand/social/posts/${postId}/captions`, jsonInit('POST', body))),
  }
}

/** The assistant's composer draft behind "Create with assistant" (?prefill=, never auto-sent). */
export const ASSISTANT_PREFILL =
  'Create a social media post in our brand style for Brand › Social about: '

export const mediaUrl = (mediaId: string, download = false) =>
  `/api/brand/social/media/${mediaId}${download ? '?download=1' : ''}`
