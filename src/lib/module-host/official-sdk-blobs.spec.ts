import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isSealed } from '$lib/server/drive-files/storage'
import { officialSdkBlobs } from './official-sdk'

// ctx.blobs (contracts/sdk/official/blobs.ts): what Drive's side-files port relied on when it built
// its stores itself (moved here from modules/drive/ports.spec.ts with drive step 2).
const saved = { ...process.env }
afterEach(() => {
  for (const k of ['DRIVE_STORAGE_DIR', 'TENANT_MASTER_KEY', 'EE_STATE_DIR']) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('ctx.blobs: a side area on disk', () => {
  it('stores next to Drive’s files, sealed under the Drive key', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ee-sdk-blobs-'))
    try {
      process.env.DRIVE_STORAGE_DIR = dir
      process.env.TENANT_MASTER_KEY = 'k'.repeat(32)
      const store = officialSdkBlobs.diskAreaStore('brand-social')
      const bytes = new TextEncoder().encode('poster')
      const { sha256 } = await store.put(bytes)
      expect(await store.get(sha256)).toEqual(bytes)
      expect(await readdir(dir)).toEqual(['brand-social'])
      const onDisk = await readFile(join(dir, 'brand-social', 'blobs', sha256.slice(0, 2), sha256.slice(2, 4), sha256))
      expect(isSealed(onDisk)).toBe(true)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('refuses without storage or key, loudly', () => {
    delete process.env.DRIVE_STORAGE_DIR
    delete process.env.EE_STATE_DIR
    delete process.env.TENANT_MASTER_KEY
    expect(() => officialSdkBlobs.diskAreaStore('brand-social')).toThrow(/not configured/)
    expect(() => officialSdkBlobs.areaStore('mail-assets')).toThrow(/not configured/)
    process.env.EE_STATE_DIR = '/var/lib/ee'
    expect(() => officialSdkBlobs.diskAreaStore('brand-social')).toThrow(/TENANT_MASTER_KEY/)
  })
})
