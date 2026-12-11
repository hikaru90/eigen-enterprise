import type { SocialPostStore } from './store'
import {
  SOCIAL_DOCUMENT_TYPES,
  SOCIAL_IMAGE_TYPES,
  SOCIAL_MAX_IMAGES,
  SOCIAL_VIDEO_TYPES,
  SocialPostError,
  type MediaSlot,
  type SocialActor,
  type SocialMedia,
  type SocialPost,
  type UploadPostFields,
} from './types'

/**
 * Uploaded social posts (Brand › Social): the files' bytes go to a
 * content-addressed blob store (wired in $lib/server/brand/social: on disk next
 * to the Drive, like the company logo), the post and its media rows to Postgres. A post is images (one, or a carousel
 * of up to SOCIAL_MAX_IMAGES), exactly one video, or exactly one PDF (a
 * LinkedIn document carousel, its pages the slides). The type is the browser's
 * declared MIME type, checked against the allowed formats; anything else is
 * refused loud.
 */

export type UploadFile = { name: string; mime: string; bytes: Uint8Array }

/** Content-addressed bytes (the app wires the disk store next to the Drive; tests use memory). */
export type SocialBlobStore = {
  put(bytes: Uint8Array): Promise<{ sha256: string; size: number }>
  get(sha256: string): Promise<Uint8Array>
  remove(sha256: string): Promise<void>
}

const IMAGES: readonly string[] = SOCIAL_IMAGE_TYPES
const VIDEOS: readonly string[] = SOCIAL_VIDEO_TYPES
const DOCUMENTS: readonly string[] = SOCIAL_DOCUMENT_TYPES
/** Every PDF starts with these bytes; a file that only claims the type is refused. */
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

export function validateUploadFiles(files: readonly UploadFile[], maxBytes: number): void {
  if (files.length === 0) throw new SocialPostError('invalid', 'Add at least one image or a video.')
  validateEachFile(files, maxBytes)
  validateComposition(files.map((f) => f.mime))
}

/** Each file on its own: a name, an allowed type, not empty, a real PDF, within the size limit. */
function validateEachFile(files: readonly UploadFile[], maxBytes: number): void {
  for (const f of files) {
    if (!f.name.trim()) throw new SocialPostError('invalid', 'Every file needs a name.')
    if (!IMAGES.includes(f.mime) && !VIDEOS.includes(f.mime) && !DOCUMENTS.includes(f.mime)) {
      throw new SocialPostError('invalid', `“${f.name}” isn’t a supported image (PNG, JPEG, WebP, GIF), video (MP4, MOV, WebM) or PDF.`)
    }
    if (f.bytes.byteLength === 0) throw new SocialPostError('invalid', `“${f.name}” is empty.`)
    if (DOCUMENTS.includes(f.mime) && !PDF_MAGIC.every((b, i) => f.bytes[i] === b)) {
      throw new SocialPostError('invalid', `“${f.name}” isn’t a PDF.`)
    }
    if (f.bytes.byteLength > maxBytes) {
      throw new SocialPostError('invalid', `“${f.name}” is larger than ${Math.round(maxBytes / (1024 * 1024))} MB.`)
    }
  }
}

/** The post's whole set of files: images (up to SOCIAL_MAX_IMAGES), or exactly one video, or exactly one PDF. */
function validateComposition(mimes: readonly string[]): void {
  const documents = mimes.filter((t) => DOCUMENTS.includes(t)).length
  if (documents > 0 && mimes.length > 1) throw new SocialPostError('invalid', 'A PDF post has exactly one PDF and no other files.')
  const videos = mimes.filter((t) => VIDEOS.includes(t)).length
  if (videos > 0 && mimes.length > 1) throw new SocialPostError('invalid', 'A video post has exactly one video and no images.')
  if (mimes.length > SOCIAL_MAX_IMAGES) throw new SocialPostError('invalid', `A carousel has at most ${SOCIAL_MAX_IMAGES} images.`)
}

export type SocialMediaService = {
  uploadPost(actor: SocialActor, fields: UploadPostFields, files: readonly UploadFile[]): Promise<SocialPost>
  deletePost(postId: string): Promise<void>
  readMedia(mediaId: string): Promise<{ media: SocialMedia; bytes: Uint8Array }>
  /**
   * Editing an uploaded post's files afterwards (owner wish 61a2ab4a). Every
   * change is checked against the whole resulting set (images up to the
   * carousel limit, or one video, or one PDF); a file taken off the post
   * frees its bytes only when no other post still uses them.
   */
  addMedia(postId: string, files: readonly UploadFile[], at?: number): Promise<SocialPost>
  replaceMedia(postId: string, mediaId: string, file: UploadFile): Promise<SocialPost>
  removeMedia(postId: string, mediaId: string): Promise<SocialPost>
  reorderMedia(postId: string, mediaIds: readonly string[]): Promise<SocialPost>
}

export function createSocialMediaService(deps: { posts: SocialPostStore; blobs: SocialBlobStore; maxUploadBytes: number }): SocialMediaService {
  async function current(postId: string): Promise<SocialPost> {
    const post = await deps.posts.get(postId)
    if (!post) throw new SocialPostError('not_found', `No social post ${postId}.`)
    if (post.source !== 'upload') throw new SocialPostError('invalid', 'A branded graphic has no uploaded files; only uploaded posts take media.')
    return post
  }
  function mediaOf(post: SocialPost, mediaId: string): SocialMedia {
    const m = post.media.find((x) => x.id === mediaId)
    if (!m) throw new SocialPostError('not_found', `No file ${mediaId} on social post ${post.id}.`)
    return m
  }
  async function store(files: readonly UploadFile[]): Promise<MediaSlot[]> {
    const out: MediaSlot[] = []
    for (const f of files) {
      const { sha256, size } = await deps.blobs.put(f.bytes)
      out.push({ add: { name: f.name.trim().slice(0, 255), mime: f.mime, size, sha256 } })
    }
    return out
  }
  /** Applies the new set; bytes taken off the post go only when nothing else uses them (they are content-addressed and shared). */
  async function apply(postId: string, slots: readonly MediaSlot[]): Promise<SocialPost> {
    const { post, dropped } = await deps.posts.setMedia(postId, slots)
    for (const sha of new Set(dropped.map((m) => m.sha256))) {
      if (!(await deps.posts.blobInUse(sha))) await deps.blobs.remove(sha)
    }
    return post
  }
  const keepAll = (post: SocialPost): MediaSlot[] => post.media.map((m) => ({ keep: m.id }))

  return {
    async addMedia(postId, files, at) {
      const post = await current(postId)
      if (files.length === 0) throw new SocialPostError('invalid', 'Add at least one file.')
      validateEachFile(files, deps.maxUploadBytes)
      validateComposition([...post.media.map((m) => m.mime), ...files.map((f) => f.mime)])
      const index = at === undefined ? post.media.length : Math.max(0, Math.min(at, post.media.length))
      const slots = keepAll(post)
      slots.splice(index, 0, ...(await store(files)))
      return apply(postId, slots)
    },
    async replaceMedia(postId, mediaId, file) {
      const post = await current(postId)
      const old = mediaOf(post, mediaId)
      validateEachFile([file], deps.maxUploadBytes)
      validateComposition(post.media.map((m) => (m.id === old.id ? file.mime : m.mime)))
      const [added] = await store([file])
      return apply(postId, post.media.map((m) => (m.id === old.id ? added : { keep: m.id })))
    },
    async removeMedia(postId, mediaId) {
      const post = await current(postId)
      mediaOf(post, mediaId)
      if (post.media.length === 1) throw new SocialPostError('invalid', 'This is the post’s only file: replace it, or delete the post.')
      return apply(postId, post.media.filter((m) => m.id !== mediaId).map((m) => ({ keep: m.id })))
    },
    async reorderMedia(postId, mediaIds) {
      const post = await current(postId)
      const ids = new Set(mediaIds)
      if (ids.size !== mediaIds.length || mediaIds.length !== post.media.length || !post.media.every((m) => ids.has(m.id))) {
        throw new SocialPostError('invalid', 'List every file of the post exactly once, in the new order.')
      }
      return apply(postId, mediaIds.map((id) => ({ keep: id })))
    },
    async uploadPost(actor, fields, files) {
      validateUploadFiles(files, deps.maxUploadBytes)
      const stored = []
      for (const f of files) {
        const { sha256, size } = await deps.blobs.put(f.bytes)
        stored.push({ name: f.name.trim().slice(0, 255), mime: f.mime, size, sha256 })
      }
      return deps.posts.createUpload(fields, stored, actor)
    },
    async deletePost(postId) {
      const media = await deps.posts.remove(postId)
      for (const sha of new Set(media.map((m) => m.sha256))) {
        if (!(await deps.posts.blobInUse(sha))) await deps.blobs.remove(sha)
      }
    },
    async readMedia(mediaId) {
      const media = await deps.posts.getMedia(mediaId)
      if (!media) throw new SocialPostError('not_found', `No social media file ${mediaId}.`)
      return { media, bytes: await deps.blobs.get(media.sha256) }
    },
  }
}
