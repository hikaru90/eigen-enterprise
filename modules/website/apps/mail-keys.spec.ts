import { describe, expect, it } from 'vitest'
import type { ModuleApiKeys } from 'eigen-sdk/official'
import { bindWebsiteTestHost } from '../test-host'
import { dbAppMailKeys, MAIL_KEY_ENV } from './mail-keys'

/** The mail-only key goes through the core's API keys (ctx.apiKeys: mail on, MCP off, only the hash kept). */
describe('dbAppMailKeys', () => {
  it('names the env an app reads', () => {
    expect(MAIL_KEY_ENV).toBe('EE_API_KEY')
  })

  it('mints a mail-only key through ctx.apiKeys; the raw key is returned once', async () => {
    const minted: Array<{ userId: string; name: string }> = []
    const apiKeys: ModuleApiKeys = {
      mintMailKey: async (i) => {
        minted.push(i)
        return { id: 'k1', raw: 'eigen_raw' }
      },
      revoke: async () => undefined,
    }
    bindWebsiteTestHost({ services: { apiKeys } })
    expect(await dbAppMailKeys().mint({ userId: 'u1', name: 'app:shop' })).toEqual({ id: 'k1', raw: 'eigen_raw' })
    expect(minted).toEqual([{ userId: 'u1', name: 'app:shop' }])
  })

  it('revoke switches the key off through ctx.apiKeys', async () => {
    const revoked: string[] = []
    bindWebsiteTestHost({ services: { apiKeys: { mintMailKey: async () => ({ id: '', raw: '' }), revoke: async (id: string) => void revoked.push(id) } } })
    await dbAppMailKeys().revoke('k1')
    expect(revoked).toEqual(['k1'])
  })
})
