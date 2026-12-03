import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { Readable } from 'node:stream'
import Busboy, { type BusboyFileStream } from '@fastify/busboy'
import { json } from '@sveltejs/kit'
import type { StagedBlob } from '$lib/server/drive-files/storage'

/**
 * Drive's HTTP upload body, read as a stream (incident 2026-12-03, P1 steps 6
 * and 7). This reverses the 12-03 decision "platform `formData()` over a
 * custom parser": formData() held the whole body in memory and the route
 * copied each file twice more, so a 100 MB upload cost ~300 MB of heap and a
 * few in parallel pushed the os workload against its 2 GB cap.
 *
 * - `readMultipartUpload` parses multipart/form-data with @fastify/busboy and
 *   hands each file part, as it arrives, to `stage` (the blob store's: hashed
 *   and written to disk as it goes). Memory per upload stays a few chunks,
 *   whatever the file's size.
 * - `uploadSlots` caps how many upload bodies one process takes in at once
 *   (DRIVE_UPLOAD_CONCURRENCY, default 4); above that the route answers 429
 *   with Retry-After and the browser's upload manager waits and sends again.
 */

/** One file part of the form, staged on disk. `truncated`: it was over the size limit (only its first bytes were kept). */
export type StreamedFile = { name: string; mime: string; staged: StagedBlob; truncated: boolean }
export type StreamedUpload = { fields: Map<string, string>; files: StreamedFile[] }

/** The body is not a multipart form (or its framing is broken). */
export class NotMultipartError extends Error {
  constructor(cause?: unknown) {
    super('the request body is not a readable multipart form', { cause })
    this.name = 'NotMultipartError'
  }
}

/**
 * Reads a multipart upload: fields by name (the first of each), and every
 * part named `file` staged through `stage`. Each file part is cut off after
 * `maxFileBytes` (`truncated`). On any failure every staged file is discarded
 * and the error is thrown (the body stream's own error as it is, e.g. the idle
 * deadline's; a broken form as NotMultipartError).
 */
export async function readMultipartUpload(
  request: Request,
  opts: { maxFileBytes: number; stage: (source: AsyncIterable<Uint8Array>) => Promise<StagedBlob> },
): Promise<StreamedUpload> {
  const type = request.headers.get('content-type')
  if (!type || !request.body) throw new NotMultipartError()
  let boy: ReturnType<typeof Busboy>
  try {
    boy = Busboy({
      headers: { 'content-type': type },
      // The name exactly as sent: Drive refuses a name with / or \ in a sentence, never trims it silently.
      preservePath: true,
      // fileSize + 1: a file of exactly the limit is not cut off; one byte more marks it truncated.
      limits: { fileSize: opts.maxFileBytes + 1, fieldSize: 64 * 1024 },
    })
  } catch (err) {
    throw new NotMultipartError(err)
  }
  const source = Readable.fromWeb(request.body as unknown as NodeReadableStream<Uint8Array>)
  const fields = new Map<string, string>()
  const open = new Set<BusboyFileStream>()
  const staging: Array<Promise<StreamedFile>> = []

  const discardAll = async () => {
    const settled = await Promise.allSettled(staging)
    await Promise.all(settled.map((s) => (s.status === 'fulfilled' ? s.value.staged.discard() : undefined)))
  }

  return new Promise<StreamedUpload>((resolve, reject) => {
    let done = false
    const fail = (err: unknown) => {
      if (done) return
      done = true
      source.unpipe(boy)
      source.destroy()
      // Ends what is still being staged (its staging rejects and removes the file).
      for (const f of open) f.destroy()
      void discardAll().finally(() => reject(err))
    }
    boy.on('field', (name, value) => {
      if (!fields.has(name)) fields.set(name, value)
    })
    boy.on('file', (field, stream, filename, _encoding, mime) => {
      if (field !== 'file') {
        stream.resume()
        return
      }
      open.add(stream)
      // Its staging sees a broken part through its own pipeline; this keeps a late error from going unheard.
      stream.on('error', () => {})
      const staged = opts
        .stage(stream)
        .then((blob) => ({ name: filename, mime, staged: blob, truncated: stream.truncated }))
        .finally(() => open.delete(stream))
      // Seen by `finish` or `fail`; never left unhandled meanwhile.
      staged.catch(() => {})
      staging.push(staged)
    })
    boy.on('finish', () => {
      void Promise.allSettled(staging).then(async (settled) => {
        if (done) return
        const broken = settled.find((s) => s.status === 'rejected')
        if (broken) return fail(broken.reason)
        done = true
        resolve({ fields, files: settled.map((s) => (s as PromiseFulfilledResult<StreamedFile>).value) })
      })
    })
    boy.on('error', (err) => fail(new NotMultipartError(err)))
    source.on('error', fail)
    source.pipe(boy)
  })
}

/** How many upload bodies one process takes in at once: DRIVE_UPLOAD_CONCURRENCY (a positive whole number), else 4. */
export const DEFAULT_UPLOAD_CONCURRENCY = 4

export function resolveUploadConcurrency(env: Record<string, string | undefined>): number {
  const raw = env.DRIVE_UPLOAD_CONCURRENCY?.trim()
  if (!raw) return DEFAULT_UPLOAD_CONCURRENCY
  const n = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0)
    throw new Error(`DRIVE_UPLOAD_CONCURRENCY must be a positive whole number of uploads, got "${raw}"`)
  return n
}

/** A counter of upload bodies in progress: `take` gives a release, or null when all `max` are in use. */
export type UploadSlots = { readonly max: number; inUse(): number; take(): (() => void) | null }

export function createUploadSlots(max: number): UploadSlots {
  if (!Number.isSafeInteger(max) || max <= 0) throw new Error(`upload slots must be a positive whole number, got ${max}`)
  let used = 0
  return {
    max,
    inUse: () => used,
    take() {
      if (used >= max) return null
      used++
      let released = false
      return () => {
        if (released) return
        released = true
        used--
      }
    },
  }
}

let live: UploadSlots | null = null

/** This process's upload slots (DRIVE_UPLOAD_CONCURRENCY read once; a bad value throws on the first upload). */
export function uploadSlots(env: Record<string, string | undefined> = process.env): UploadSlots {
  live ??= createUploadSlots(resolveUploadConcurrency(env))
  return live
}

/** All upload slots are taken: answered 429 before the body is read. */
export class UploadsBusyError extends Error {
  constructor() {
    super('every upload slot of this process is in use')
    this.name = 'UploadsBusyError'
  }
}

/** Seconds a client waits before sending a refused upload again. */
export const UPLOAD_RETRY_AFTER_SECONDS = 3
export const UPLOADS_BUSY_SENTENCE =
  'Drive is taking in as many uploads as it can right now; send this file again in a few seconds.'

/** 429 with Retry-After: the browser's upload manager waits that long and sends the file again. */
export function uploadsBusyResponse(): Response {
  return json(
    { error: UPLOADS_BUSY_SENTENCE, code: 'busy' },
    { status: 429, headers: { 'retry-after': String(UPLOAD_RETRY_AFTER_SECONDS), 'cache-control': 'no-store' } },
  )
}
