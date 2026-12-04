import { randomUUID } from 'node:crypto'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { formatBytes } from '$lib/server/drive-files/limits'
import { STAGING_DIR, type StagedBlob } from '$lib/server/drive-files/storage'

/**
 * Big Drive uploads in parts (wish 39774b9d: "files over 500 MB don't upload,
 * mostly videos or CAD files"). One request per file can't carry a multi-GB
 * video reliably: the os request body limit (BODY_SIZE_LIMIT) caps it, and one
 * dropped connection at 90 % starts it all over. So a big file is a session:
 *
 *   open (name, size, folder) → append part at offset → … → finish
 *
 * Each part is appended to ONE staged file (the blob store's own `stage`,
 * sealed under a one-off key, hashed as it goes): the parts feed a single
 * stream into it, a part's body is read only as fast as the staged file is
 * written, so memory stays a few chunks whatever the file's size. A part that
 * breaks off keeps what arrived; the client asks again at `received` (a wrong
 * offset is refused with the count the server has). Sessions live in this
 * process; an idle one is dropped with its staged bytes, and the
 * `.part` files a dead process left behind are swept (`sweepStaleStaging`).
 */

/** How big a part the browser sends: well under the os request body limit (ee/src/body-limit.ts, 110M). */
export const UPLOAD_PART_BYTES = 32 * 1024 * 1024
/** The largest part the server takes in one request. */
export const MAX_UPLOAD_PART_BYTES = 64 * 1024 * 1024
/** A session that gets no part for this long is dropped (its staged bytes too). */
export const UPLOAD_SESSION_IDLE_MS = 15 * 60_000
/** A staged .part file untouched this long belongs to no live upload (sessions idle out after 15 minutes). */
export const STALE_STAGING_MS = 24 * 60 * 60_000

export type UploadSessionMeta = { folderId: string | null; name: string; size: number; mime: string | null }

export type UploadSessionErrorCode = 'not_found' | 'offset' | 'incomplete' | 'too_large' | 'invalid' | 'busy'

/** A session refusal: `received` (offset, incomplete) is how many bytes the server has. */
export class UploadSessionError extends Error {
  constructor(
    readonly code: UploadSessionErrorCode,
    message: string,
    readonly received: number | null = null,
  ) {
    super(message)
    this.name = 'UploadSessionError'
  }
}

export const SESSION_GONE_SENTENCE =
  'This upload is no longer on the server (it sat idle too long or the server restarted); send the file again.'

type Part = { body: AsyncIterable<Uint8Array>; done: (err: unknown) => void }
type Session = {
  owner: string
  meta: UploadSessionMeta
  received: number
  /** A part is being appended right now. */
  appending: boolean
  /** The next part (or the end) for the feed, once it asks. */
  wake: ((next: Part | 'end') => void) | null
  pending: Part | 'end' | null
  /** The part being read now (told when the session drops under it). */
  current: Part | null
  staging: Promise<StagedBlob>
  staged: StagedBlob | null
  broken: unknown
  timer: ReturnType<typeof setTimeout> | null
}

export type UploadSessions = ReturnType<typeof createUploadSessions>

export function createUploadSessions(deps: {
  stage: (source: AsyncIterable<Uint8Array>) => Promise<StagedBlob>
  maxFileBytes: number
  idleMs?: number
}) {
  const idleMs = deps.idleMs ?? UPLOAD_SESSION_IDLE_MS
  const live = new Map<string, Session>()

  function find(owner: string, id: string): Session {
    const s = live.get(id)
    if (!s || s.owner !== owner) throw new UploadSessionError('not_found', SESSION_GONE_SENTENCE)
    return s
  }

  function touch(id: string, s: Session) {
    if (s.timer) clearTimeout(s.timer)
    s.timer = setTimeout(() => drop(id, new UploadSessionError('not_found', SESSION_GONE_SENTENCE)), idleMs)
    s.timer.unref?.()
  }

  /** Ends the session: its feed fails (the staging removes its .part file) or its staged file is discarded. */
  function drop(id: string, why: unknown) {
    const s = live.get(id)
    if (!s) return
    live.delete(id)
    if (s.timer) clearTimeout(s.timer)
    s.broken ??= why
    // A part read when the staged file failed (disk full, …) is told why; its feed is gone.
    s.current?.done(why)
    s.current = null
    if (s.staged) void s.staged.discard().catch(() => {})
    else {
      const fail = { body: failing(why), done: () => {} }
      if (s.wake) {
        const w = s.wake
        s.wake = null
        w(fail)
      } else if (s.pending === null) s.pending = fail
    }
  }

  /** A body that fails at once: handed to the feed, it ends the staging (which removes its .part file). */
  const failing = (why: unknown): AsyncIterable<Uint8Array> => ({
    [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(why) }),
  })

  function next(s: Session): Promise<Part | 'end'> {
    if (s.pending !== null) {
      const p = s.pending
      s.pending = null
      return Promise.resolve(p)
    }
    return new Promise((resolve) => (s.wake = resolve))
  }

  function hand(s: Session, item: Part | 'end') {
    if (s.wake) {
      const w = s.wake
      s.wake = null
      w(item)
    } else s.pending = item
  }

  /** One stream for the whole file: each part's bytes in turn, until the end. */
  async function* feed(s: Session, id: string): AsyncIterable<Uint8Array> {
    for (;;) {
      const part = await next(s)
      if (part === 'end') return
      s.current = part
      let err: unknown = null
      try {
        for await (const chunk of part.body) {
          if (s.received + chunk.byteLength > s.meta.size) {
            const over = new UploadSessionError(
              'too_large',
              `“${s.meta.name}” sent more than the ${formatBytes(s.meta.size)} it announced; send the file again.`,
            )
            part.done(over)
            drop(id, over)
            throw over
          }
          s.received += chunk.byteLength
          yield chunk
        }
      } catch (e) {
        if (e instanceof UploadSessionError && e.code === 'too_large') throw e
        // A drop's failing body ends the whole file (the staging removes its .part file).
        if (!live.has(id)) {
          part.done(e)
          throw e
        }
        // A body that broke off: what arrived stays; the feed waits for the next part.
        err = e
      } finally {
        if (s.current === part) s.current = null
      }
      part.done(err)
    }
  }

  return {
    open(owner: string, meta: UploadSessionMeta): { id: string } {
      if (!Number.isSafeInteger(meta.size) || meta.size < 0)
        throw new UploadSessionError('invalid', 'Say how big the file is: size is a whole number of bytes.')
      if (!meta.name) throw new UploadSessionError('invalid', 'Name the file.')
      if (meta.size > deps.maxFileBytes)
        throw new UploadSessionError(
          'too_large',
          `“${meta.name}” is ${formatBytes(meta.size)}; files can be at most ${formatBytes(deps.maxFileBytes)}.`,
        )
      const id = randomUUID()
      const s: Session = {
        owner,
        meta,
        received: 0,
        appending: false,
        wake: null,
        pending: null,
        current: null,
        staging: Promise.resolve(null as unknown as StagedBlob),
        staged: null,
        broken: null,
        timer: null,
      }
      s.staging = deps.stage(feed(s, id))
      s.staging.then(
        (blob) => (s.staged = blob),
        (err) => {
          s.broken ??= err
          drop(id, err)
        },
      )
      live.set(id, s)
      touch(id, s)
      return { id }
    },

    /** How many bytes of the file the server has. */
    received(owner: string, id: string): number {
      return find(owner, id).received
    },

    /** Appends one part at `offset` (must be what the server has); resolves with the new count. */
    async append(owner: string, id: string, offset: number, body: AsyncIterable<Uint8Array>): Promise<{ received: number }> {
      const s = find(owner, id)
      if (s.appending) throw new UploadSessionError('busy', 'A part of this file is still being received; wait for its answer.', s.received)
      if (offset !== s.received)
        throw new UploadSessionError('offset', `The server has ${s.received} bytes of “${s.meta.name}”; send from there.`, s.received)
      s.appending = true
      touch(id, s)
      try {
        await new Promise<void>((ok, fail) => hand(s, { body, done: (err) => (err ? fail(err) : ok()) }))
      } finally {
        s.appending = false
        if (live.has(id)) touch(id, s)
      }
      return { received: s.received }
    },

    /**
     * Every byte arrived: the staged file, for Drive to take. Its `discard` is
     * the session's (a refused upload keeps it, so a clash answered later
     * finishes again without sending the file); `close` throws it away.
     */
    async finish(owner: string, id: string): Promise<{ meta: UploadSessionMeta; staged: StagedBlob }> {
      const s = find(owner, id)
      if (s.appending) throw new UploadSessionError('busy', 'A part of this file is still being received; wait for its answer.', s.received)
      if (!s.staged) {
        if (s.received !== s.meta.size)
          throw new UploadSessionError(
            'incomplete',
            `The server has ${formatBytes(s.received)} of “${s.meta.name}” (${formatBytes(s.meta.size)}); send the rest first.`,
            s.received,
          )
        hand(s, 'end')
        await s.staging
      }
      touch(id, s)
      const staged = s.staged!
      return {
        meta: s.meta,
        staged: {
          sha256: staged.sha256,
          size: staged.size,
          commit: () => staged.commit(),
          read: () => staged.read(),
          discard: async () => {},
        },
      }
    },

    /** Done with the session (landed, refused or cancelled): what is still staged goes. */
    close(owner: string, id: string): void {
      find(owner, id)
      drop(id, new UploadSessionError('not_found', SESSION_GONE_SENTENCE))
    },
  }
}

/** Removes staged `.part` files under `root` untouched for STALE_STAGING_MS: what a process that died mid-upload left. */
export async function sweepStaleStaging(root: string, now: Date): Promise<{ removed: number }> {
  const dir = join(root, STAGING_DIR)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { removed: 0 }
    throw err
  }
  let removed = 0
  for (const name of names) {
    if (!name.endsWith('.part')) continue
    const path = join(dir, name)
    const info = await stat(path).catch(() => null)
    if (!info || now.getTime() - info.mtime.getTime() <= STALE_STAGING_MS) continue
    await rm(path, { force: true })
    removed++
  }
  return { removed }
}

let current: UploadSessions | null = null
/** This process's upload sessions (built on first use with the live Drive's staging and maximum). */
export function uploadSessions(build: () => UploadSessions): UploadSessions {
  current ??= build()
  return current
}
