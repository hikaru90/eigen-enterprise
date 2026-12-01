import { describe, expect, it } from 'vitest'
import {
  BackupEmailError,
  backupAddressFor,
  getBackupEmail,
  memoryBackupEmailStore,
  removeBackupEmail,
  setBackupEmail,
  verifyBackupEmail,
  type BackupEmailDeps,
} from './backup-email'

/** Contribute 979cad5c: a backup address, verified by a code sent to it, that sign-in codes can go to. */
function setup() {
  let clock = Date.parse('2026-12-01T09:00:00Z')
  const sent: Array<{ to: string; subject: string; text: string }> = []
  let next = 0
  const codes = ['123456', '654321', '111111', '222222']
  const deps: BackupEmailDeps = {
    store: memoryBackupEmailStore(),
    primaryEmailOf: async (userId) => ({ ana: 'ana@acme.test', ben: 'ben@acme.test' })[userId] ?? null,
    userIdByEmail: async (email) => ({ 'ana@acme.test': 'ana', 'ben@acme.test': 'ben' })[email] ?? null,
    send: async (mail) => {
      sent.push(mail)
    },
    now: () => new Date(clock),
    newCode: () => codes[next++ % codes.length]!,
  }
  return { deps, sent, tick: (ms: number) => (clock += ms) }
}

describe('backup email', () => {
  it('is only used once verified by the code sent to it', async () => {
    const { deps, sent } = setup()
    expect(await getBackupEmail(deps, 'ana')).toBeNull()
    const pending = await setBackupEmail(deps, 'ana', ' Ana.Private@Example.test ')
    expect(pending).toEqual({ email: 'ana.private@example.test', verified: false })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'ana.private@example.test' })
    expect(sent[0]!.text).toContain('123456')
    // Not verified yet: sign-in codes don't go there.
    expect(await backupAddressFor(deps, 'ana@acme.test')).toBeNull()

    expect(await verifyBackupEmail(deps, 'ana', '123456')).toEqual({ email: 'ana.private@example.test', verified: true })
    expect(await backupAddressFor(deps, 'ANA@acme.test')).toBe('ana.private@example.test')
    expect(await backupAddressFor(deps, 'nobody@acme.test')).toBeNull()
  })

  it('refuses a wrong code, an expired one, and too many tries', async () => {
    const { deps, tick } = setup()
    await setBackupEmail(deps, 'ana', 'ana@private.test')
    await expect(verifyBackupEmail(deps, 'ana', '000000')).rejects.toMatchObject({ code: 'wrong_code' })
    for (let i = 0; i < 4; i++) await verifyBackupEmail(deps, 'ana', '000000').catch(() => {})
    // Five wrong tries: even the right code no longer works; a new one has to be sent.
    await expect(verifyBackupEmail(deps, 'ana', '123456')).rejects.toMatchObject({ code: 'too_many_tries' })

    tick(61_000)
    await setBackupEmail(deps, 'ana', 'ana@private.test')
    tick(11 * 60_000)
    await expect(verifyBackupEmail(deps, 'ana', '654321')).rejects.toMatchObject({ code: 'expired' })
  })

  it('sends at most one code a minute, refuses the main address and junk', async () => {
    const { deps, sent, tick } = setup()
    await setBackupEmail(deps, 'ana', 'ana@private.test')
    await expect(setBackupEmail(deps, 'ana', 'ana@private.test')).rejects.toMatchObject({ code: 'too_soon' })
    expect(sent).toHaveLength(1)
    tick(60_000)
    await setBackupEmail(deps, 'ana', 'other@private.test')
    expect(sent).toHaveLength(2)
    await expect(setBackupEmail(deps, 'ana', 'ANA@acme.test')).rejects.toMatchObject({ code: 'invalid' })
    await expect(setBackupEmail(deps, 'ana', 'not an address')).rejects.toBeInstanceOf(BackupEmailError)
  })

  it('a new address replaces a verified one only once it is verified itself; remove drops it', async () => {
    const { deps, tick } = setup()
    await setBackupEmail(deps, 'ana', 'first@private.test')
    await verifyBackupEmail(deps, 'ana', '123456')
    tick(60_000)
    expect(await setBackupEmail(deps, 'ana', 'second@private.test')).toEqual({ email: 'second@private.test', verified: false })
    expect(await backupAddressFor(deps, 'ana@acme.test')).toBeNull()
    await verifyBackupEmail(deps, 'ana', '654321')
    expect(await backupAddressFor(deps, 'ana@acme.test')).toBe('second@private.test')
    await removeBackupEmail(deps, 'ana')
    expect(await getBackupEmail(deps, 'ana')).toBeNull()
    expect(await backupAddressFor(deps, 'ana@acme.test')).toBeNull()
  })

  it('verifying with nothing pending says so', async () => {
    const { deps } = setup()
    await expect(verifyBackupEmail(deps, 'ben', '123456')).rejects.toMatchObject({ code: 'nothing_pending' })
  })
})
