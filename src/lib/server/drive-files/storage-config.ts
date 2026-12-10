import { hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type postgres from 'postgres'
import { z } from 'zod'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'
import { awsObjectStore, driveObjectNameKey, routedBlobStore, s3BlobStore, type ObjectStore, type S3BlobStore } from './s3-store'
import { blobPath, diskBlobStore, driveBlobKey, isSealed, SEAL_MAGIC, sha256Hex, STAGING_DIR, type BlobStore, type StagingBlobStore } from './storage'

/**
 * Where Drive keeps its bytes (round 5 W5, plan/phase-drive-storage.md).
 *
 * One row in drive_storage (migration 0235). No row, or backend 'local', is
 * the explicit default: blobs on the server's disk. Backend 's3' (saved by a
 * person, only after a passing round trip) sends every new blob to the bucket
 * and reads from the bucket first, then the disk, so files stay readable while
 * the copy job moves the disk blobs across. A bucket write that fails fails
 * the upload; it never lands on disk instead.
 *
 * The secret access key is sealed (AES-256-GCM envelope) under a key derived
 * from TENANT_MASTER_KEY, like the Drive blob key: never in plain settings,
 * never returned by a read, never logged.
 */

export type CopyState = 'idle' | 'running' | 'done' | 'failed'

export type DriveStorageRow = {
  backend: 'local' | 's3'
  bucket: string | null
  region: string | null
  endpoint: string | null
  prefix: string
  pathStyle: boolean
  accessKeyId: string | null
  secretSealed: string | null
  updatedBy: string | null
  updatedAt: Date
  copyState: CopyState
  copyTotal: number
  copyCopied: number
  copySkipped: number
  copyFailed: number
  copyError: string | null
  copyStartedAt: Date | null
  copyFinishedAt: Date | null
}

export type CopyProgress = Pick<
  DriveStorageRow,
  'copyState' | 'copyTotal' | 'copyCopied' | 'copySkipped' | 'copyFailed' | 'copyError' | 'copyStartedAt' | 'copyFinishedAt'
>

export type DriveStorageRepo = {
  read(): Promise<DriveStorageRow | null>
  saveS3(v: { bucket: string; region: string; endpoint: string | null; prefix: string; pathStyle: boolean; accessKeyId: string; secretSealed: string; updatedBy: string }): Promise<void>
  saveCopy(p: CopyProgress): Promise<void>
}

/** The settings a person types (secret null: keep the saved one). */
export type S3Settings = {
  bucket: string
  region: string
  endpoint: string | null
  prefix: string
  pathStyle: boolean
  accessKeyId: string
  secretAccessKey: string | null
}

/** A complete connection, the secret opened (kept in memory only). */
export type S3Connection = Omit<S3Settings, 'secretAccessKey'> & { secretAccessKey: string }

const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v)

export const s3SettingsInput = z
  .object({
    bucket: z.string().trim().min(3).max(255).describe('The bucket name.'),
    region: z.string().trim().min(1).max(64).describe('The bucket region (e.g. eu-central-1; for Hetzner fsn1, nbg1 or hel1; for R2 "auto").'),
    endpoint: z
      .preprocess(blankToNull, z.string().trim().url().refine((u) => u.startsWith('https://'), 'The endpoint must be an https:// URL').nullable())
      .optional()
      .describe('The S3 API endpoint for a non-AWS provider (Hetzner, R2, MinIO). Omit for AWS S3.'),
    prefix: z.string().trim().max(200).optional().describe('A folder inside the bucket for this company (optional).'),
    path_style: z.boolean().optional().describe('Path-style addressing (MinIO and some providers need it). Default false.'),
    access_key_id: z.string().trim().min(1).max(256),
    secret_access_key: z
      .preprocess(blankToNull, z.string().min(1).max(512).nullable())
      .optional()
      .describe('The secret access key. Omit to keep the saved one. Never shown again.'),
  })
  .strict()

export function parseS3Settings(input: unknown): S3Settings {
  const i = s3SettingsInput.parse(input)
  return {
    bucket: i.bucket,
    region: i.region,
    endpoint: i.endpoint ?? null,
    prefix: (i.prefix ?? '').replace(/^\/+|\/+$/g, ''),
    pathStyle: i.path_style ?? false,
    accessKeyId: i.access_key_id,
    secretAccessKey: i.secret_access_key ?? null,
  }
}

const SECRET_AAD = 'drive_storage|secret_access_key'

function secretKey(env: Record<string, string | undefined>): Buffer {
  const master = env.TENANT_MASTER_KEY?.trim()
  if (!master) throw new Error('TENANT_MASTER_KEY is required: the Drive S3 secret is sealed with a key derived from it')
  return Buffer.from(hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.alloc(0), 'eigenEnterprise drive s3 secret v1', 32))
}

export function sealS3Secret(env: Record<string, string | undefined>, secret: string): string {
  return encryptEnvelope(secret, secretKey(env), SECRET_AAD)
}

export function openS3Secret(env: Record<string, string | undefined>, sealed: string): string {
  return decryptEnvelope(sealed, secretKey(env), SECRET_AAD)
}

/** Saves the settings and switches new writes to S3 (the caller tested the connection first). */
export async function saveS3Settings(repo: DriveStorageRepo, env: Record<string, string | undefined>, s: S3Settings, author: string): Promise<void> {
  const saved = await repo.read()
  const secretSealed = s.secretAccessKey ? sealS3Secret(env, s.secretAccessKey) : saved?.secretSealed
  if (!secretSealed) throw new Error('A secret access key is required the first time the S3 settings are saved.')
  await repo.saveS3({ bucket: s.bucket, region: s.region, endpoint: s.endpoint, prefix: s.prefix, pathStyle: s.pathStyle, accessKeyId: s.accessKeyId, secretSealed, updatedBy: author })
}

/** The full connection for typed settings, the saved secret filling in a blank one. */
export async function connectionFor(repo: DriveStorageRepo, env: Record<string, string | undefined>, s: S3Settings): Promise<S3Connection> {
  if (s.secretAccessKey) return { ...s, secretAccessKey: s.secretAccessKey }
  const saved = await repo.read()
  if (!saved?.secretSealed) throw new Error('A secret access key is required: none is saved yet.')
  return { ...s, secretAccessKey: openS3Secret(env, saved.secretSealed) }
}

/** The saved connection, or null for local. */
export function savedConnection(row: DriveStorageRow | null, env: Record<string, string | undefined>): S3Connection | null {
  if (!row || row.backend !== 's3') return null
  if (!row.bucket || !row.region || !row.accessKeyId || !row.secretSealed) throw new Error('drive_storage says s3 but its settings are incomplete')
  return {
    bucket: row.bucket,
    region: row.region,
    endpoint: row.endpoint,
    prefix: row.prefix,
    pathStyle: row.pathStyle,
    accessKeyId: row.accessKeyId,
    secretAccessKey: openS3Secret(env, row.secretSealed),
  }
}

export type DriveStorageView = {
  backend: 'local' | 's3'
  s3: { bucket: string; region: string; endpoint: string | null; prefix: string; pathStyle: boolean; accessKeyId: string; hasSecret: true; updatedBy: string | null; updatedAt: string } | null
  copy: { state: CopyState; total: number; copied: number; skipped: number; failed: number; error: string | null; startedAt: string | null; finishedAt: string | null }
}

/** What a read shows: never the secret, sealed or not. */
export function driveStorageView(row: DriveStorageRow | null): DriveStorageView {
  const copy = {
    state: row?.copyState ?? 'idle',
    total: row?.copyTotal ?? 0,
    copied: row?.copyCopied ?? 0,
    skipped: row?.copySkipped ?? 0,
    failed: row?.copyFailed ?? 0,
    error: row?.copyError ?? null,
    startedAt: row?.copyStartedAt?.toISOString() ?? null,
    finishedAt: row?.copyFinishedAt?.toISOString() ?? null,
  }
  if (!row || row.backend !== 's3') return { backend: 'local', s3: null, copy }
  return {
    backend: 's3',
    s3: {
      bucket: row.bucket!,
      region: row.region!,
      endpoint: row.endpoint,
      prefix: row.prefix,
      pathStyle: row.pathStyle,
      accessKeyId: row.accessKeyId!,
      hasSecret: true,
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt.toISOString(),
    },
    copy,
  }
}

/** The object prefix for a connection: "<prefix>/" or "". */
export const objectPrefixOf = (c: { prefix: string }) => (c.prefix ? `${c.prefix}/` : '')

/** The real bucket for a connection (AWS SDK v3; any S3-compatible endpoint). */
export async function liveObjectsFor(c: S3Connection): Promise<ObjectStore> {
  const { S3Client } = await import('@aws-sdk/client-s3')
  const client = new S3Client({
    region: c.region,
    ...(c.endpoint ? { endpoint: c.endpoint } : {}),
    forcePathStyle: c.pathStyle,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  })
  return awsObjectStore(client, c.bucket)
}

export function s3StoreFor(
  objects: ObjectStore,
  c: { prefix: string },
  env: Record<string, string | undefined>,
  localRoot: string,
  area?: string,
): S3BlobStore {
  // A side area's objects live under their own prefix (<prefix>/<area>/drive/…), so Drive's own
  // listing (<prefix>/drive/…, its blob sweep) never sees them.
  const prefix = area ? `${objectPrefixOf(c)}${area}/` : objectPrefixOf(c)
  return s3BlobStore({ objects, prefix, key: driveBlobKey(env), nameKey: driveObjectNameKey(env), stagingDir: join(localRoot, STAGING_DIR) })
}

/**
 * Drive's blob store, choosing the backend on every call from the saved row:
 * the disk while it is local, the bucket (reads falling back to the disk)
 * once S3 is saved — no restart, every slot sees the switch on its next call.
 * One bucket client per saved settings version.
 */
export function driveBlobStoreFrom(deps: {
  repo: DriveStorageRepo
  env: Record<string, string | undefined>
  localRoot: string
  objectsFor: (c: S3Connection) => ObjectStore | Promise<ObjectStore>
  /** The plan's storage limit: asked before new bytes land on this server's disk (the company's own bucket is its own). */
  assertStorage?: (size: number, isStored: () => Promise<boolean>) => Promise<void>
  /**
   * A side area of another module (drive.side-files liveStore): its own disk root (`localRoot`)
   * and, once S3 is saved, its own object prefix `<prefix>/<area>/` — never Drive's own blobs.
   */
  area?: string
}): StagingBlobStore {
  const disk = diskBlobStore(deps.localRoot, driveBlobKey(deps.env))
  const local = deps.assertStorage ? limitedBlobStore(disk, deps.assertStorage) : disk
  let cached: { version: string; store: StagingBlobStore } | null = null
  const current = async (): Promise<StagingBlobStore> => {
    const row = await deps.repo.read()
    const c = savedConnection(row, deps.env)
    if (!c) return local
    const version = `${row!.updatedAt.getTime()}|${row!.bucket}|${row!.prefix}`
    if (cached?.version !== version) {
      const remote = s3StoreFor(await deps.objectsFor(c), c, deps.env, deps.localRoot, deps.area)
      cached = { version, store: routedBlobStore({ local, remote }) }
    }
    return cached.store
  }
  return {
    put: async (bytes) => (await current()).put(bytes),
    stage: async (source) => (await current()).stage(source),
    get: async (sha) => (await current()).get(sha),
    async *stream(sha) {
      yield* (await current()).stream(sha)
    },
    has: async (sha) => (await current()).has(sha),
    remove: async (sha) => (await current()).remove(sha),
    list: async () => (await current()).list(),
    removeIfOlderThan: async (sha, before) => (await current()).removeIfOlderThan(sha, before),
  }
}

/** A store that asks `assertStorage` before it takes new bytes. */
export function limitedBlobStore(store: StagingBlobStore, assertStorage: (size: number, isStored: () => Promise<boolean>) => Promise<void>): StagingBlobStore {
  return {
    ...store,
    put: async (bytes) => {
      await assertStorage(bytes.byteLength, () => store.has(sha256Hex(bytes)))
      return store.put(bytes)
    },
    stage: async (source) => {
      const staged = await store.stage(source)
      return {
        sha256: staged.sha256,
        size: staged.size,
        read: () => staged.read(),
        discard: () => staged.discard(),
        commit: async () => {
          await assertStorage(staged.size, () => store.has(staged.sha256))
          return staged.commit()
        },
      }
    },
  }
}

/** Write, read back and delete one throwaway object under the prefix. Throws the bucket's own error. */
export async function testS3RoundTrip(objects: ObjectStore, prefix: string): Promise<{ ok: true; bytes: number }> {
  const key = `${prefix}drive-test/${randomUUID()}`
  const probe = randomBytes(64)
  await objects.put(key, probe, probe.length)
  try {
    const body = await objects.get(key)
    if (!body) throw new Error('The test object was written but could not be read back (not found).')
    const parts: Buffer[] = []
    for await (const c of body) parts.push(Buffer.from(c))
    if (!Buffer.concat(parts).equals(probe)) throw new Error('The test object read back with different bytes.')
  } finally {
    await objects.delete(key)
  }
  return { ok: true, bytes: probe.length }
}

async function headOf(path: string): Promise<Buffer> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(SEAL_MAGIC.length)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

/**
 * Copies every blob on disk into the bucket, byte for byte as it is sealed on
 * disk (no unsealing on the way). Idempotent and resumable: a blob already in
 * the bucket is skipped, so a run after a failure or a restart only copies the
 * rest. Progress is saved as it goes (copy_*). Nothing is removed from disk; a
 * plain (not yet sealed) blob is never sent in the clear — it counts as failed
 * and is named. The first bucket error stops the run as failed.
 */
export async function copyLocalBlobsToS3(deps: {
  localRoot: string
  local: BlobStore
  remote: S3BlobStore
  repo: DriveStorageRepo
  now?: () => Date
}): Promise<{ state: CopyState; total: number; copied: number; skipped: number; failed: number; error: string | null }> {
  const now = deps.now ?? (() => new Date())
  const row = await deps.repo.read()
  if (!row || row.backend !== 's3') throw new Error('S3 storage is not configured for Drive: save and test the S3 settings first.')
  const blobs = await deps.local.list()
  const p: CopyProgress = {
    copyState: 'running',
    copyTotal: blobs.length,
    copyCopied: 0,
    copySkipped: 0,
    copyFailed: 0,
    copyError: null,
    copyStartedAt: now(),
    copyFinishedAt: null,
  }
  await deps.repo.saveCopy(p)
  const plain: string[] = []
  const result = () => ({ state: p.copyState, total: p.copyTotal, copied: p.copyCopied, skipped: p.copySkipped, failed: p.copyFailed, error: p.copyError })
  try {
    for (const { sha256: sha } of blobs) {
      if (await deps.remote.has(sha)) {
        p.copySkipped++
      } else {
        const path = blobPath(deps.localRoot, sha)
        let size: number
        try {
          size = (await stat(path)).size
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            p.copySkipped++ // removed by the blob sweep meanwhile
            await deps.repo.saveCopy(p)
            continue
          }
          throw err
        }
        if (!isSealed(await headOf(path))) {
          plain.push(sha)
          p.copyFailed++
        } else {
          await deps.remote.putSealed(sha, createReadStream(path) as AsyncIterable<Uint8Array>, size)
          p.copyCopied++
        }
      }
      await deps.repo.saveCopy(p)
    }
  } catch (err) {
    p.copyState = 'failed'
    p.copyError = err instanceof Error ? err.message : String(err)
    p.copyFinishedAt = now()
    await deps.repo.saveCopy(p)
    return result()
  }
  p.copyState = plain.length > 0 ? 'failed' : 'done'
  p.copyError = plain.length > 0 ? `${plain.length} blob(s) on disk are not sealed yet and were not copied (the startup sealing pass seals them): ${plain.join(', ')}` : null
  p.copyFinishedAt = now()
  await deps.repo.saveCopy(p)
  return result()
}

/** Tests only. */
export function memoryDriveStorageRepo(): DriveStorageRepo {
  let row: DriveStorageRow | null = null
  let tick = 0
  const blank = (): DriveStorageRow => ({
    backend: 'local',
    bucket: null,
    region: null,
    endpoint: null,
    prefix: '',
    pathStyle: false,
    accessKeyId: null,
    secretSealed: null,
    updatedBy: null,
    updatedAt: new Date(),
    copyState: 'idle',
    copyTotal: 0,
    copyCopied: 0,
    copySkipped: 0,
    copyFailed: 0,
    copyError: null,
    copyStartedAt: null,
    copyFinishedAt: null,
  })
  return {
    read: async () => (row ? { ...row } : null),
    async saveS3(v) {
      row = { ...(row ?? blank()), ...v, backend: 's3', updatedAt: new Date(Date.now() + ++tick) }
    },
    async saveCopy(p) {
      row = { ...(row ?? blank()), ...p }
    },
  }
}

type Raw = {
  backend: 'local' | 's3'
  bucket: string | null
  region: string | null
  endpoint: string | null
  prefix: string
  path_style: boolean
  access_key_id: string | null
  secret_sealed: string | null
  updated_by: string | null
  updated_at: Date
  copy_state: CopyState
  copy_total: number
  copy_copied: number
  copy_skipped: number
  copy_failed: number
  copy_error: string | null
  copy_started_at: Date | null
  copy_finished_at: Date | null
}

/** The live row (migration 0235), through any postgres handle. */
export function pgDriveStorageRepo(sql: () => postgres.Sql): DriveStorageRepo {
  return {
    async read() {
      const [r] = await sql()<Raw[]>`SELECT * FROM drive_storage WHERE id = 'drive'`
      if (!r) return null
      return {
        backend: r.backend,
        bucket: r.bucket,
        region: r.region,
        endpoint: r.endpoint,
        prefix: r.prefix,
        pathStyle: r.path_style,
        accessKeyId: r.access_key_id,
        secretSealed: r.secret_sealed,
        updatedBy: r.updated_by,
        updatedAt: r.updated_at,
        copyState: r.copy_state,
        copyTotal: r.copy_total,
        copyCopied: r.copy_copied,
        copySkipped: r.copy_skipped,
        copyFailed: r.copy_failed,
        copyError: r.copy_error,
        copyStartedAt: r.copy_started_at,
        copyFinishedAt: r.copy_finished_at,
      }
    },
    async saveS3(v) {
      await sql()`
        INSERT INTO drive_storage (id, backend, bucket, region, endpoint, prefix, path_style, access_key_id, secret_sealed, updated_by, updated_at)
        VALUES ('drive', 's3', ${v.bucket}, ${v.region}, ${v.endpoint}, ${v.prefix}, ${v.pathStyle}, ${v.accessKeyId}, ${v.secretSealed}, ${v.updatedBy}, now())
        ON CONFLICT (id) DO UPDATE SET backend = 's3', bucket = EXCLUDED.bucket, region = EXCLUDED.region, endpoint = EXCLUDED.endpoint,
          prefix = EXCLUDED.prefix, path_style = EXCLUDED.path_style, access_key_id = EXCLUDED.access_key_id,
          secret_sealed = EXCLUDED.secret_sealed, updated_by = EXCLUDED.updated_by, updated_at = now()`
    },
    async saveCopy(p) {
      await sql()`
        INSERT INTO drive_storage (id, copy_state, copy_total, copy_copied, copy_skipped, copy_failed, copy_error, copy_started_at, copy_finished_at)
        VALUES ('drive', ${p.copyState}, ${p.copyTotal}, ${p.copyCopied}, ${p.copySkipped}, ${p.copyFailed}, ${p.copyError}, ${p.copyStartedAt}, ${p.copyFinishedAt})
        ON CONFLICT (id) DO UPDATE SET copy_state = EXCLUDED.copy_state, copy_total = EXCLUDED.copy_total, copy_copied = EXCLUDED.copy_copied,
          copy_skipped = EXCLUDED.copy_skipped, copy_failed = EXCLUDED.copy_failed, copy_error = EXCLUDED.copy_error,
          copy_started_at = EXCLUDED.copy_started_at, copy_finished_at = EXCLUDED.copy_finished_at`
    },
  }
}
