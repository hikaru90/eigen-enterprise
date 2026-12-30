import { describe, expect, it, vi } from 'vitest'
import { companyLogoFrom, officialSdkCompanyLogo } from './official-sdk'

// Outside a request (a film finished in the background) getDb() throws; companyDb() has the pool.
vi.mock('$lib/server/db', () => ({ companyDb: () => 'the pool' }))
vi.mock('$lib/server/company/store', () => ({
  companyProfileStore: () => {
    throw new Error('getDb() was called outside an active request (missing app DB context)')
  },
  dbCompanyProfileStore: (db: unknown) => ({ get: async () => (db === 'the pool' ? { name: 'Acme', logo: { sha256: 'a'.repeat(64), mime: 'image/png' } } : null) }),
}))
vi.mock('$lib/server/company/logo', async (original) => ({
  ...(await original<object>()),
  companyLogoBlobs: () => ({ has: async () => true, get: async () => new Uint8Array([7]) }),
}))

/** ctx.companyLogo (brand on the SDK): moved here from modules/brand/server/material.spec.ts with the read itself. */

const sha = 'a'.repeat(64)

function storage(logo: { sha256: string; mime: 'image/png' } | null, onDisk = true) {
  return {
    store: {
      get: async () => (logo ? { name: 'Acme', logo, updatedBy: 'ana', updatedAt: new Date() } : null),
      setName: async () => {},
      setLogo: async () => ({ previous: null }),
    },
    blobs: {
      put: async () => ({ sha256: sha, size: 1 }),
      get: async () => new Uint8Array([9]),
      has: async () => onDisk,
      remove: async () => {},
    },
  }
}

describe('companyLogoFrom', () => {
  it('reads the current company logo’s bytes and type', async () => {
    await expect(companyLogoFrom(storage({ sha256: sha, mime: 'image/png' }) as never)).resolves.toEqual({
      mime: 'image/png',
      bytes: new Uint8Array([9]),
    })
  })

  it('no logo set → null; a logo missing on disk fails loud', async () => {
    await expect(companyLogoFrom(storage(null) as never)).resolves.toBeNull()
    await expect(companyLogoFrom(storage({ sha256: sha, mime: 'image/png' }, false) as never)).rejects.toThrow(/missing on disk/)
  })
})

describe('ctx.companyLogo', () => {
  it('answers in background work, outside any request', async () => {
    await expect(officialSdkCompanyLogo.current()).resolves.toEqual({ mime: 'image/png', bytes: new Uint8Array([7]) })
  })
})
