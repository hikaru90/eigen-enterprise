import { randomBytes } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const key = randomBytes(32)
const viaMock = vi.fn(async () => key)
const requestKeyMock = vi.fn(async () => {
  throw new Error('getDb() was called outside an active request (missing app DB context)')
})

vi.mock('$lib/server/crypto/company-keys', () => ({
  getOrCreateCompanyDek: requestKeyMock,
  getOrCreateCompanyDekVia: viaMock,
}))
vi.mock('$lib/server/crypto/tenant-keys', () => ({ getOrCreateTenantDek: vi.fn() }))
vi.mock('$lib/server/crypto/thought-seal-scope', () => ({ thoughtSealScopeOf: vi.fn() }))

const db = { handle: 'admin' } as never
const at = { userId: 'company', table: 'brain_content', column: 'text' }

// Background work (the company graph's compiler) runs with no request: the company key must come
// through the handle it holds, never through getDb() (live bug, 2026-12-03: every item failed once the
// key's 5-minute cache ran out).
describe('company values through a given handle', () => {
  beforeEach(() => vi.clearAllMocks())

  it('seals and opens with the key read through the handle, with no request context', async () => {
    const { encryptCompanyValueVia, decryptCompanyValueVia, decryptTenantValue } = await import('./tenant-encryption')
    const sealed = await encryptCompanyValueVia(db, { ...at, plaintext: 'Pilot: 15 Teams' })
    expect(viaMock).toHaveBeenCalledWith(db)
    expect(requestKeyMock).not.toHaveBeenCalled()
    await expect(decryptCompanyValueVia(db, { ...at, ciphertext: sealed })).resolves.toBe('Pilot: 15 Teams')
    // Same envelope and AAD as encryptTenantValue's company scope: request-side reads still open it.
    requestKeyMock.mockResolvedValueOnce(key)
    await expect(decryptTenantValue({ ...at, ciphertext: sealed })).resolves.toBe('Pilot: 15 Teams')
  })

  it('stays bound to its owner, table and column', async () => {
    const { encryptCompanyValueVia, decryptCompanyValueVia } = await import('./tenant-encryption')
    const sealed = await encryptCompanyValueVia(db, { ...at, plaintext: 'x' })
    await expect(decryptCompanyValueVia(db, { ...at, column: 'other', ciphertext: sealed })).rejects.toThrow()
  })
})
