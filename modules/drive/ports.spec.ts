import { describe, expect, it } from 'vitest'
import { driveSideFilesPort } from './ports'

describe('drive.side-files (the port Drive gives Brand › Social)', () => {
  it('stores an area next to Drive’s files, sealed, and refuses without storage or key', async () => {
    const { mkdtemp, readdir, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const path = await import('node:path')
    const dir = await mkdtemp(path.join(tmpdir(), 'ee-side-files-'))
    try {
      const port = driveSideFilesPort({ DRIVE_STORAGE_DIR: dir, TENANT_MASTER_KEY: 'k'.repeat(32), DRIVE_MAX_UPLOAD_BYTES: '4096' })
      const store = port.store('brand-social')
      expect(port.store('brand-social')).toBe(store)
      const bytes = new TextEncoder().encode('poster')
      const { sha256, size } = await store.put(bytes)
      expect(size).toBe(bytes.length)
      expect(await store.get(sha256)).toEqual(bytes)
      expect(await readdir(dir)).toEqual(['brand-social'])
      expect(port.maxUploadBytes()).toBe(4096)
      await store.remove(sha256)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    expect(() => driveSideFilesPort({}).store('brand-social')).toThrow(/not configured/)
    expect(() => driveSideFilesPort({}).liveStore('mail-assets')).toThrow(/not configured/)
    expect(() => driveSideFilesPort({ EE_STATE_DIR: '/var/lib/ee' }).store('brand-social')).toThrow(/TENANT_MASTER_KEY/)
  })
})
