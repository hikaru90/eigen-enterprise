import { describe, expect, it } from 'vitest'
import { bindTestPageHost, bindTestPageActions, officialTestContext } from 'eigen-sdk/official/test-kernel'
import { bindBrandContext } from '../context'

// The SDK's page host and page actions (the core's in the app): the one error shape.
bindTestPageHost()
bindTestPageActions()
// The context the core's module host binds; it gives no ports here, so Drive's is unavailable.
bindBrandContext(officialTestContext({ moduleId: 'brand' }))
import type { DriveSideFilesPort } from 'eigen-sdk/official'
import { socialMediaFiles } from './social'

describe('socialMediaFiles (Drive’s side files, area brand-social)', () => {
  it('keeps Social’s files in Drive’s brand-social area, with Drive’s upload limit', async () => {
    const store = { put: async () => ({ sha256: 'x', size: 1 }), get: async () => new Uint8Array(), remove: async () => {} }
    const areas: string[] = []
    const port: DriveSideFilesPort = {
      store: (area) => (areas.push(area), store),
      liveStore: () => {
        throw new Error('Social keeps its files in a disk area, never a live one')
      },
      maxUploadBytes: () => 1234,
    }
    expect(await socialMediaFiles(async () => port)).toEqual({ blobs: store, maxUploadBytes: 1234 })
    expect(areas).toEqual(['brand-social'])
  })

  it('fails loud when Drive does not provide the port (never a default location)', async () => {
    await expect(socialMediaFiles()).rejects.toMatchObject({ code: 'port_unavailable' })
  })
})
