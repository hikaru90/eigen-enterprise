import { join } from 'node:path'
import sharp, { type Metadata } from 'sharp'
import { fixedAreaBlobStore } from '$lib/server/drive-files/live-storage'
import { resolveDriveStorageDir, type BlobStore } from '$lib/server/drive-files/storage'
import { AVATAR_MIME, AVATAR_UPLOAD_MIMES, MAX_AVATAR_BYTES } from '$lib/profile/profile'

/**
 * Profile pictures (P-5): the browser crops and resizes to a square 256 px
 * picture and sends it in a format every browser can encode (PNG); the agent
 * and the CLI may send PNG, JPEG or WebP. The server decodes what it got with
 * sharp, checks the square 64–512 px shape, and stores it as WebP — so no
 * browser has to encode WebP itself (Safari cannot; wish 3b8b825f). The bytes
 * are stored content-addressed with the Drive's blob helper — in their own
 * namespace (<drive dir>/profile), so the Drive's unused-blob cleanup never
 * removes a picture and Drive behaviour is unchanged.
 */

export { AVATAR_MIME, AVATAR_UPLOAD_MIMES, MAX_AVATAR_BYTES }
export const MIN_AVATAR_PX = 64
export const MAX_AVATAR_PX = 512
const AVATAR_WEBP_QUALITY = 90

export type AvatarRefusal = { ok: false; status: 400 | 413 | 415; error: string }
export type PreparedAvatar = { ok: true; webp: Uint8Array; width: number; height: number } | AvatarRefusal

const SHARP_FORMAT: Record<(typeof AVATAR_UPLOAD_MIMES)[number], string> = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpeg',
}

/**
 * What the upload routes and tools accept, turned into the stored WebP; every
 * refusal says why. The declared type must match the bytes (a PNG sent as
 * image/jpeg is refused, not guessed).
 */
export async function prepareAvatar(bytes: Uint8Array, contentType: string | null): Promise<PreparedAvatar> {
  const type = (contentType ?? '').split(';')[0].trim().toLowerCase()
  if (!(AVATAR_UPLOAD_MIMES as readonly string[]).includes(type)) {
    return {
      ok: false,
      status: 415,
      error: `A profile picture must be sent as ${AVATAR_UPLOAD_MIMES.join(', ')} (got ${type || 'no type'}).`,
    }
  }
  if (bytes.byteLength === 0) return { ok: false, status: 400, error: 'The picture is empty.' }
  if (bytes.byteLength > MAX_AVATAR_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `The picture is too large (${Math.ceil(bytes.byteLength / 1024)} KB; at most ${MAX_AVATAR_BYTES / 1024} KB).`,
    }
  }
  const expected = SHARP_FORMAT[type as (typeof AVATAR_UPLOAD_MIMES)[number]]
  let meta: Metadata
  try {
    meta = await sharp(bytes, { failOn: 'error' }).metadata()
  } catch {
    return { ok: false, status: 400, error: `The picture is not a readable ${type} image.` }
  }
  if (meta.format !== expected) {
    return { ok: false, status: 400, error: `The picture was sent as ${type}, but its bytes are ${meta.format ?? 'an unknown format'}.` }
  }
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (width !== height) {
    return { ok: false, status: 400, error: `The picture must be square (got ${width}×${height}).` }
  }
  if (width < MIN_AVATAR_PX || width > MAX_AVATAR_PX) {
    return {
      ok: false,
      status: 400,
      error: `The picture must be between ${MIN_AVATAR_PX} and ${MAX_AVATAR_PX} pixels wide (got ${width}).`,
    }
  }
  const webp = await sharp(bytes, { failOn: 'error' })
    .webp(meta.hasAlpha ? { lossless: true, effort: 4 } : { quality: AVATAR_WEBP_QUALITY, effort: 4 })
    .toBuffer()
  return { ok: true, webp: new Uint8Array(webp), width, height }
}

/** <drive storage dir>/profile — fails loud like the Drive when no storage is configured. */
export function resolveAvatarStorageDir(env: Record<string, string | undefined>): string {
  return join(resolveDriveStorageDir(env), 'profile')
}

let live: BlobStore | null = null

export function avatarBlobs(env: Record<string, string | undefined> = process.env): BlobStore {
  live ??= fixedAreaBlobStore('profile', env)
  return live
}

/** Where a staged avatar goes: the content-addressed avatar blob store (its put). */
export type AvatarStage = { put(bytes: Uint8Array): Promise<{ sha256: string }> }

export type StagedAvatar = { ok: true; sha256: string } | AvatarRefusal

/**
 * A custom AI co-worker avatar, staged: checks and converts the bytes
 * (prepareAvatar) and stores the WebP content-addressed, returning the hash coworkers.create /
 * coworkers.update take as avatar_sha256. No record changes here. Shared by
 * POST /api/people/avatar/upload and the coworkers.avatar_upload tool.
 */
export async function stageCoworkerAvatar(bytes: Uint8Array, contentType: string | null, store: AvatarStage): Promise<StagedAvatar> {
  const prepared = await prepareAvatar(bytes, contentType)
  if (!prepared.ok) return prepared
  const { sha256 } = await store.put(prepared.webp)
  return { ok: true, sha256 }
}
