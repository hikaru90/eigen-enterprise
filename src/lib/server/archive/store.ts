import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { link, mkdir, open, readFile, stat, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { cloudFilesFromEnv, cloudObjectStore } from '$lib/server/drive-files/cloud-files'
import { objectNameOf, type ObjectStore } from '$lib/server/drive-files/s3-store'

/**
 * The archive's byte store (GoBD, plan/phase-business-ledger.md A1): content-addressed, sealed
 * blobs under the workload's state dir. Unlike Drive's store it has no remove and never
 * overwrites: archived bytes can only be added. Kept apart from Drive (own dir, own key, own
 * magic) so Drive's storage mode or sweep can never touch it.
 *
 * Layout: <root>/blobs/<sha[0..2]>/<sha[2..4]>/<sha>
 * File = ARCHIVE_SEAL_MAGIC | iv (12) | AES-256-GCM ciphertext | tag (16); the AAD binds the
 * plaintext sha256, so a blob moved under another name does not open.
 */

export type ArchiveStore = {
  put(bytes: Uint8Array): Promise<{ sha256: string; size: number; existed: boolean }>
  get(sha256: string): Promise<Buffer>
  has(sha256: string): Promise<boolean>
}

/** ARCHIVE_STORAGE_DIR, else $EE_STATE_DIR/archive, else refuse (never a default location). */
export function resolveArchiveStorageDir(env: Record<string, string | undefined>): string {
  const explicit = env.ARCHIVE_STORAGE_DIR?.trim()
  if (explicit) return explicit
  const substrate = env.EE_STATE_DIR?.trim()
  if (substrate) return join(substrate, 'archive')
  throw new Error(
    'The archive store is not configured: set ARCHIVE_STORAGE_DIR to a writable directory, or run under the ee substrate which injects EE_STATE_DIR (the archive then lives at $EE_STATE_DIR/archive). Refusing to guess — archived documents must never land in a default location.',
  )
}

export const ARCHIVE_SEAL_MAGIC = Buffer.from('EEARCHIVE-SEALED\u0000\u0001', 'latin1')
const IV_BYTES = 12
const TAG_BYTES = 16
const SHA256 = /^[0-9a-f]{64}$/

/** HKDF of TENANT_MASTER_KEY, so every slot and a restore with the same master key open the same blobs. */
export function archiveBlobKey(env: Record<string, string | undefined>): Buffer {
  const master = env.TENANT_MASTER_KEY?.trim()
  if (!master) throw new Error('TENANT_MASTER_KEY is required: archived documents are sealed at rest with a key derived from it')
  return Buffer.from(hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.alloc(0), 'eigenEnterprise archive blob seal v1', 32))
}

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const aadOf = (sha: string) => Buffer.from(`archive-blob|sha256:${sha}`, 'utf8')

export function sealArchiveBlob(key: Buffer, sha: string, plain: Uint8Array): Buffer {
  const iv = randomBytes(IV_BYTES)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(aadOf(sha))
  const body = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([ARCHIVE_SEAL_MAGIC, iv, body, c.getAuthTag()])
}

export function openArchiveBlob(key: Buffer, sha: string, sealed: Buffer): Buffer {
  if (sealed.length < ARCHIVE_SEAL_MAGIC.length + IV_BYTES + TAG_BYTES || !sealed.subarray(0, ARCHIVE_SEAL_MAGIC.length).equals(ARCHIVE_SEAL_MAGIC))
    throw new Error(`archive blob ${sha} is not a sealed archive blob`)
  const iv = sealed.subarray(ARCHIVE_SEAL_MAGIC.length, ARCHIVE_SEAL_MAGIC.length + IV_BYTES)
  const d = createDecipheriv('aes-256-gcm', key, iv)
  d.setAAD(aadOf(sha))
  d.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES))
  try {
    return Buffer.concat([d.update(sealed.subarray(ARCHIVE_SEAL_MAGIC.length + IV_BYTES, sealed.length - TAG_BYTES)), d.final()])
  } catch (err) {
    throw new Error(`archive blob ${sha} does not open with the archive key (changed on disk, moved, or sealed under another TENANT_MASTER_KEY)`, { cause: err })
  }
}

export function archiveBlobPath(root: string, sha: string): string {
  if (!SHA256.test(sha)) throw new Error(`not a sha256 blob name: ${sha}`)
  return join(root, 'blobs', sha.slice(0, 2), sha.slice(2, 4), sha)
}

const code = (err: unknown) => (err as NodeJS.ErrnoException).code

async function fsyncDir(dir: string): Promise<void> {
  const h = await open(dir, 'r')
  try {
    await h.sync()
  } finally {
    await h.close()
  }
}

export function diskArchiveStore(root: string, key: Buffer): ArchiveStore {
  if (key.length !== 32) throw new Error('the archive blob key must be 32 bytes')
  const has = async (sha: string) => {
    try {
      await stat(archiveBlobPath(root, sha))
      return true
    } catch (err) {
      if (code(err) === 'ENOENT') return false
      throw err
    }
  }
  return {
    has,
    async put(bytes) {
      const sha = sha256Hex(bytes)
      const target = archiveBlobPath(root, sha)
      if (await has(sha)) return { sha256: sha, size: bytes.byteLength, existed: true }
      await mkdir(dirname(target), { recursive: true })
      // tmp + fsync, then link(): link fails on an existing name, so a blob is never overwritten
      // (a concurrent writer of the same bytes wins harmlessly) and never half-written.
      const tmp = `${target}.${randomUUID()}.tmp`
      const h = await open(tmp, 'wx')
      try {
        await h.writeFile(sealArchiveBlob(key, sha, bytes))
        await h.sync()
      } finally {
        await h.close()
      }
      let existed = false
      try {
        await link(tmp, target)
      } catch (err) {
        if (code(err) !== 'EEXIST') {
          await unlink(tmp)
          throw err
        }
        existed = true
      }
      await unlink(tmp)
      await fsyncDir(dirname(target))
      return { sha256: sha, size: bytes.byteLength, existed }
    },
    async get(sha) {
      const plain = openArchiveBlob(key, sha, await readFile(archiveBlobPath(root, sha)))
      // GCM already authenticates; the re-hash proves the name still is what the bytes are.
      const actual = sha256Hex(plain)
      if (actual !== sha) throw new Error(`archive blob ${sha} opened to bytes hashing to ${actual}: refusing to return them`)
      return plain
    },
  }
}

/** Object names in the hosting's bucket are encrypted, like Drive's, under the archive's own key. */
export function archiveObjectNameKey(env: Record<string, string | undefined>): Buffer {
  const master = env.TENANT_MASTER_KEY?.trim()
  if (!master) throw new Error('TENANT_MASTER_KEY is required: archive object names are derived from it')
  return Buffer.from(hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.alloc(0), 'eigenEnterprise archive object name v1', 32))
}

/**
 * The archive in the hosting's bucket (a company whose files live there): the same sealed bytes, added only. The
 * control plane refuses to delete anything in this area. `disk` is read first, for documents archived before the
 * server heard where its files belong.
 */
export function objectArchiveStore(objects: ObjectStore, disk: ArchiveStore, key: Buffer, nameKey: Buffer): ArchiveStore {
  if (key.length !== 32) throw new Error('the archive blob key must be 32 bytes')
  const nameOf = (sha: string) => objectNameOf(nameKey, sha)
  const has = async (sha: string) => (await disk.has(sha)) || (await objects.head(nameOf(sha))) !== null
  return {
    has,
    async put(bytes) {
      const sha = sha256Hex(bytes)
      const done = { sha256: sha, size: bytes.byteLength }
      if (await has(sha)) return { ...done, existed: true }
      const sealed = sealArchiveBlob(key, sha, bytes)
      await objects.put(nameOf(sha), sealed, sealed.length)
      return { ...done, existed: false }
    },
    async get(sha) {
      if (await disk.has(sha)) return disk.get(sha)
      const body = await objects.get(nameOf(sha))
      if (!body) throw new Error(`archive blob ${sha} is not in the file storage`)
      const parts: Buffer[] = []
      for await (const c of body) parts.push(Buffer.from(c))
      const plain = openArchiveBlob(key, sha, Buffer.concat(parts))
      const actual = sha256Hex(plain)
      if (actual !== sha) throw new Error(`archive blob ${sha} opened to bytes hashing to ${actual}: refusing to return them`)
      return plain
    },
  }
}

/** The store at the configured location, sealed under TENANT_MASTER_KEY. */
export function liveArchiveStore(env: Record<string, string | undefined> = process.env): ArchiveStore {
  const root = resolveArchiveStorageDir(env)
  const key = archiveBlobKey(env)
  const disk = diskArchiveStore(root, key)
  const config = cloudFilesFromEnv(env)
  if (!config) return disk
  return objectArchiveStore(cloudObjectStore({ config, area: 'archive', stagingDir: join(root, 'staging') }), disk, key, archiveObjectNameKey(env))
}
