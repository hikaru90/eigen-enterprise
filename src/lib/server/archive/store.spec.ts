import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ARCHIVE_SEAL_MAGIC, archiveBlobKey, archiveBlobPath, diskArchiveStore, resolveArchiveStorageDir, sha256Hex } from './store'

const key = archiveBlobKey({ TENANT_MASTER_KEY: 'spec-master-key' })

describe('resolveArchiveStorageDir', () => {
  it('prefers ARCHIVE_STORAGE_DIR, then $EE_STATE_DIR/archive', () => {
    expect(resolveArchiveStorageDir({ ARCHIVE_STORAGE_DIR: '/x', EE_STATE_DIR: '/s' })).toBe('/x')
    expect(resolveArchiveStorageDir({ EE_STATE_DIR: '/s' })).toBe('/s/archive')
  })
  it('refuses without a location', () => {
    expect(() => resolveArchiveStorageDir({})).toThrow(/not configured/)
  })
  it('needs TENANT_MASTER_KEY for the key', () => {
    expect(() => archiveBlobKey({})).toThrow(/TENANT_MASTER_KEY/)
  })
})

describe('diskArchiveStore', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'archive-store-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('stores sealed, reads back, dedupes', async () => {
    const store = diskArchiveStore(root, key)
    const bytes = Buffer.from('Rechnung 42')
    const a = await store.put(bytes)
    expect(a).toEqual({ sha256: sha256Hex(bytes), size: bytes.length, existed: false })
    const raw = await readFile(archiveBlobPath(root, a.sha256))
    expect(raw.subarray(0, ARCHIVE_SEAL_MAGIC.length).equals(ARCHIVE_SEAL_MAGIC)).toBe(true)
    expect(raw.includes(bytes)).toBe(false)
    expect((await store.get(a.sha256)).equals(bytes)).toBe(true)
    expect(await store.has(a.sha256)).toBe(true)
    expect((await store.put(bytes)).existed).toBe(true)
  })

  it('has no remove', () => {
    expect('remove' in diskArchiveStore(root, key)).toBe(false)
  })

  it('throws on a changed blob and under another key', async () => {
    const store = diskArchiveStore(root, key)
    const { sha256 } = await store.put(Buffer.from('original'))
    await expect(diskArchiveStore(root, archiveBlobKey({ TENANT_MASTER_KEY: 'other' })).get(sha256)).rejects.toThrow(/does not open/)
    const path = archiveBlobPath(root, sha256)
    const raw = await readFile(path)
    raw[raw.length - 20] ^= 0xff
    await writeFile(path, raw)
    await expect(store.get(sha256)).rejects.toThrow(/does not open/)
  })
})
