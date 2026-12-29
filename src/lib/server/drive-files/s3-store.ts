import { createCipheriv, createDecipheriv, hkdfSync } from 'node:crypto'
import { PassThrough, Readable } from 'node:stream'
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import {
  isSealed,
  openSealedBlob,
  sealBlob,
  sha256Hex,
  stageBlobTo,
  unsealStream,
  type BlobStore,
  type StagingBlobStore,
} from './storage'

/**
 * Drive blobs in an S3-compatible bucket (round 5 W5, plan/phase-drive-storage.md):
 * AWS S3, Hetzner, R2, MinIO — anything that speaks the S3 API.
 *
 * Objects are stored exactly as on disk: sealed with the Drive blob key
 * (storage.ts, SEAL_MAGIC | iv | ciphertext | tag, additional data binds the
 * plaintext sha256), so the bucket's operator only ever holds ciphertext.
 * Object names are opaque: <prefix>drive/<hex(AES-256-ECB(nameKey, sha256))>.
 * Deterministic (dedupe and lookups need no index) and reversible with the
 * key (the blob sweep lists names back to shas), but neither a file name nor
 * the content hash is visible in the bucket. ECB is safe here: the plaintext
 * is a uniformly random 32-byte hash, never structured data.
 */

const SHA256 = /^[0-9a-f]{64}$/

/** The key object names are encrypted with: HKDF of TENANT_MASTER_KEY, like the blob key. Fails loud without it. */
export function driveObjectNameKey(env: Record<string, string | undefined>): Buffer {
  const master = env.TENANT_MASTER_KEY?.trim()
  if (!master) throw new Error('TENANT_MASTER_KEY is required: Drive object names in S3 are derived from it')
  return Buffer.from(hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.alloc(0), 'eigenEnterprise drive s3 object name v1', 32))
}

export function objectNameOf(nameKey: Buffer, sha: string): string {
  if (!SHA256.test(sha)) throw new Error(`not a sha256 blob name: ${sha}`)
  const c = createCipheriv('aes-256-ecb', nameKey, null)
  c.setAutoPadding(false)
  return Buffer.concat([c.update(Buffer.from(sha, 'hex')), c.final()]).toString('hex')
}

export function shaOfObjectName(nameKey: Buffer, name: string): string {
  if (!SHA256.test(name)) throw new Error(`not a Drive object name: ${name}`)
  const d = createDecipheriv('aes-256-ecb', nameKey, null)
  d.setAutoPadding(false)
  return Buffer.concat([d.update(Buffer.from(name, 'hex')), d.final()]).toString('hex')
}

/** The few object operations Drive needs; awsObjectStore is the real one, memoryObjectStore the test one. */
export type ObjectStore = {
  /** Writes the whole object (exactly `length` bytes); an erroring body leaves no object. */
  put(key: string, body: Buffer | AsyncIterable<Uint8Array>, length: number): Promise<void>
  /** The object's bytes, or null when there is no such object. */
  get(key: string): Promise<AsyncIterable<Uint8Array> | null>
  head(key: string): Promise<{ modifiedAt: Date } | null>
  /** Refreshes the object's time (a copy onto itself); false when there is no such object. */
  touch(key: string): Promise<boolean>
  delete(key: string): Promise<void>
  list(prefix: string): AsyncIterable<{ key: string; modifiedAt: Date }>
}

type SdkError = { name?: string; $metadata?: { httpStatusCode?: number } }
const isNotFound = (err: unknown) => {
  const e = err as SdkError
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404
}

export function awsObjectStore(client: Pick<S3Client, 'send'>, bucket: string): ObjectStore {
  const send = client.send.bind(client) as (cmd: unknown) => Promise<Record<string, unknown>>
  const head: ObjectStore['head'] = async (key) => {
    try {
      const r = await send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
      return { modifiedAt: (r.LastModified as Date | undefined) ?? new Date() }
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }
  return {
    async put(key, body, length) {
      const Body = Buffer.isBuffer(body) ? body : Readable.from(body)
      await send(new PutObjectCommand({ Bucket: bucket, Key: key, Body, ContentLength: length, ContentType: 'application/octet-stream' }))
    },
    async get(key) {
      try {
        const r = await send(new GetObjectCommand({ Bucket: bucket, Key: key }))
        const body = r.Body as AsyncIterable<Uint8Array> | undefined
        if (!body) throw new Error(`S3 GetObject ${key} returned no body`)
        return body
      } catch (err) {
        if (isNotFound(err)) return null
        throw err
      }
    },
    head,
    async touch(key) {
      try {
        await send(
          new CopyObjectCommand({ Bucket: bucket, Key: key, CopySource: `${bucket}/${key}`, MetadataDirective: 'REPLACE', ContentType: 'application/octet-stream' }),
        )
        return true
      } catch (err) {
        if (isNotFound(err)) return false
        throw err
      }
    },
    async delete(key) {
      await send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
    },
    async *list(prefix) {
      let token: string | undefined
      do {
        const r = await send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }))
        for (const o of (r.Contents as Array<{ Key?: string; LastModified?: Date }> | undefined) ?? []) {
          if (o.Key) yield { key: o.Key, modifiedAt: o.LastModified ?? new Date(0) }
        }
        token = r.IsTruncated ? (r.NextContinuationToken as string | undefined) : undefined
      } while (token)
    },
  }
}

/** An in-memory bucket (tests, and nothing else). */
export function memoryObjectStore() {
  const objects = new Map<string, { body: Buffer; modifiedAt: Date }>()
  const store: ObjectStore & { dump(): Map<string, { body: Buffer; modifiedAt: Date }> } = {
    dump: () => objects,
    async put(key, body, length) {
      let bytes: Buffer
      if (Buffer.isBuffer(body)) bytes = body
      else {
        const parts: Buffer[] = []
        for await (const c of body) parts.push(Buffer.from(c))
        bytes = Buffer.concat(parts)
      }
      if (bytes.length !== length) throw new Error(`put ${key}: ${bytes.length} bytes, ${length} announced`)
      objects.set(key, { body: bytes, modifiedAt: new Date() })
    },
    async get(key) {
      const o = objects.get(key)
      if (!o) return null
      const body = Buffer.from(o.body)
      return (async function* () {
        for (let i = 0; i < body.length; i += 1024) yield body.subarray(i, i + 1024)
      })()
    },
    async head(key) {
      const o = objects.get(key)
      return o ? { modifiedAt: o.modifiedAt } : null
    },
    async touch(key) {
      const o = objects.get(key)
      if (!o) return false
      o.modifiedAt = new Date()
      return true
    },
    async delete(key) {
      objects.delete(key)
    },
    async *list(prefix) {
      for (const [key, o] of [...objects]) if (key.startsWith(prefix)) yield { key, modifiedAt: o.modifiedAt }
    },
  }
  return store
}

export type S3BlobStore = StagingBlobStore & {
  /** Puts an already sealed blob (the copy job: the bytes go across as they are on disk). */
  putSealed(sha: string, sealed: AsyncIterable<Uint8Array>, length: number): Promise<void>
}

/**
 * A Drive blob store in a bucket. Staging (an upload in flight) stays on local
 * disk under `stagingDir`, sealed under a one-off key; commit streams it into
 * the bucket. Every bucket error is thrown as it is: never a local write instead.
 */
export function s3BlobStore(opts: { objects: ObjectStore; prefix: string; key: Buffer; nameKey: Buffer; stagingDir: string }): S3BlobStore {
  const { objects, key, nameKey, stagingDir } = opts
  if (key.length !== 32) throw new Error('the Drive blob key must be 32 bytes')
  const base = `${opts.prefix}drive/`
  const keyOf = (sha: string) => `${base}${objectNameOf(nameKey, sha)}`
  const missing = (sha: string) => new Error(`Drive blob ${sha} is not in the S3 bucket (object ${keyOf(sha)})`)
  const fetch = async (sha: string) => {
    const body = await objects.get(keyOf(sha))
    if (!body) throw missing(sha)
    return body
  }
  return {
    async put(bytes) {
      const sha = sha256Hex(bytes)
      if (await objects.touch(keyOf(sha))) return { sha256: sha, size: bytes.byteLength, created: false }
      const sealed = sealBlob(key, sha, bytes)
      await objects.put(keyOf(sha), sealed, sealed.length)
      return { sha256: sha, size: bytes.byteLength, created: true }
    },
    async putSealed(sha, sealed, length) {
      await objects.put(keyOf(sha), sealed, length)
    },
    async get(sha) {
      const parts: Buffer[] = []
      for await (const c of await fetch(sha)) parts.push(Buffer.from(c))
      const raw = Buffer.concat(parts)
      if (!isSealed(raw)) throw new Error(`Drive blob ${sha} in the S3 bucket is not a sealed blob`)
      return new Uint8Array(openSealedBlob(key, sha, raw))
    },
    async *stream(sha) {
      yield* unsealStream(key, sha, await fetch(sha))
    },
    stage(source) {
      return stageBlobTo(stagingDir, key, source, {
        refresh: (sha) => objects.touch(keyOf(sha)),
        async write(sha, pipeInto, length) {
          // The upload reads what the sealing pipeline writes; either failing fails the commit.
          const body = new PassThrough()
          let sealError: unknown = null
          const sealing = pipeInto(body)
          sealing.catch((e: unknown) => (sealError = e)) // surfaced below, after the upload settles
          const upload = objects.put(keyOf(sha), body, length)
          try {
            await upload
          } catch (err) {
            // A sealing failure first (the staged bytes changed) is the cause; the upload only saw its stream end.
            const cause = sealError
            body.destroy()
            await sealing.catch(() => undefined)
            throw cause ?? err
          }
          await sealing
        },
      })
    },
    has: async (sha) => (await objects.head(keyOf(sha))) !== null,
    async remove(sha) {
      await objects.delete(keyOf(sha))
    },
    async list() {
      const out: Array<{ sha256: string; modifiedAt: Date }> = []
      for await (const o of objects.list(base)) {
        const name = o.key.slice(base.length)
        if (SHA256.test(name)) out.push({ sha256: shaOfObjectName(nameKey, name), modifiedAt: o.modifiedAt })
      }
      return out
    },
    async removeIfOlderThan(sha, before) {
      // No rename in a bucket: a put landing between the check and the delete loses its blob
      // until it is written again (the sweep's grace period makes that window hours wide apart).
      const seen = await objects.head(keyOf(sha))
      if (!seen || seen.modifiedAt.getTime() >= before.getTime()) return false
      await objects.delete(keyOf(sha))
      return true
    },
  }
}

/**
 * S3 configured while local blobs may still be there (the copy job running, or
 * not run yet): new bytes go to the bucket only — a failed bucket write fails,
 * it never lands on disk instead — and reads look in the bucket first, then on
 * disk. Removing clears both.
 */
export function routedBlobStore(opts: {
  local: BlobStore
  remote: StagingBlobStore
  /** Where a read looks first; 'local' spares a server whose disk is (nearly) empty a round trip per read. */
  readFirst?: 'remote' | 'local'
}): StagingBlobStore {
  const { local, remote, readFirst = 'remote' } = opts
  const holder = async (sha: string): Promise<BlobStore> =>
    readFirst === 'local' ? ((await local.has(sha)) ? local : remote) : (await remote.has(sha)) ? remote : local
  return {
    put: (bytes) => remote.put(bytes),
    stage: (source) => remote.stage(source),
    get: async (sha) => (await holder(sha)).get(sha),
    async *stream(sha) {
      yield* (await holder(sha)).stream(sha)
    },
    has: async (sha) => (readFirst === 'local' ? (await local.has(sha)) || (await remote.has(sha)) : (await remote.has(sha)) || (await local.has(sha))),
    async remove(sha) {
      await remote.remove(sha)
      await local.remove(sha)
    },
    async list() {
      const all = new Map<string, Date>()
      for (const b of [...(await local.list()), ...(await remote.list())]) {
        const seen = all.get(b.sha256)
        if (!seen || seen < b.modifiedAt) all.set(b.sha256, b.modifiedAt)
      }
      return [...all].map(([sha256, modifiedAt]) => ({ sha256, modifiedAt }))
    },
    async removeIfOlderThan(sha, before) {
      const a = await remote.removeIfOlderThan(sha, before)
      const b = await local.removeIfOlderThan(sha, before)
      return a || b
    },
  }
}
