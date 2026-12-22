import { describe, expect, it, vi } from 'vitest'

const { rows } = vi.hoisted(() => ({ rows: { saved: [] as unknown[] } }))
vi.mock('$lib/server/crypto/tenant-encryption', () => ({ decryptTenantValue: async () => 'sk-decrypted' }))
vi.mock('$lib/server/db', () => ({
  withDbUser: async (_userId: string, fn: (db: unknown) => Promise<unknown>) =>
    fn({ select: () => ({ from: () => ({ where: async () => rows.saved }) }) }),
}))

import { hasSavedByokLlmCredentials } from './preferences'

const row = (over: Record<string, unknown> = {}) => ({ baseUrl: 'https://gateway.example/v1', apiKey: '', apiKeyEncrypted: 'sealed', authType: 'api_key', ...over })

describe('hasSavedByokLlmCredentials', () => {
  it('counts a saved endpoint and key', async () => {
    rows.saved = [row()]
    await expect(hasSavedByokLlmCredentials('u1')).resolves.toBe(true)
  })

  it('a row the gateway refuses is no credential (the removed Copilot sign-in, OpenRouter): its owner is asked to connect a provider', async () => {
    rows.saved = [row({ authType: 'oauth', apiKey: 'gho_x' }), row({ baseUrl: 'https://openrouter.ai/api/v1' })]
    await expect(hasSavedByokLlmCredentials('u1')).resolves.toBe(false)
    rows.saved = [...rows.saved, row()]
    await expect(hasSavedByokLlmCredentials('u1')).resolves.toBe(true)
  })
})
