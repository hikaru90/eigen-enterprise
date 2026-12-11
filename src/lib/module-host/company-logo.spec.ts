import { describe, expect, it } from 'vitest'
import { companyLogoFrom } from './official-sdk'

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

