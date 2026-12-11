import { describe, expect, it } from 'vitest'
import { officialTestContext, testBlobs } from 'eigen-sdk/official/test-kernel'
import { bindDriveContext } from './context'
import { driveSideFilesPort } from './ports'

// Sealing at rest and the loud refusal without storage or key are the host's blob store
// (src/lib/module-host/official-sdk-blobs.spec.ts); here Drive's port over it.
describe('drive.side-files (the port Drive gives Brand › Social)', () => {
  it('stores an area next to Drive’s files, one store per area, with Drive’s upload limit', async () => {
    const { mkdtemp, readdir, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const path = await import('node:path')
    const dir = await mkdtemp(path.join(tmpdir(), 'ee-side-files-'))
    try {
      bindDriveContext({ ...officialTestContext({ moduleId: 'drive' }), blobs: testBlobs(dir) } as never)
      const port = driveSideFilesPort({ DRIVE_MAX_UPLOAD_BYTES: '4096' })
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
  })
})
