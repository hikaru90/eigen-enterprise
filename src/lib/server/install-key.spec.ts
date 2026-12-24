import { describe, expect, it } from 'vitest'
import type { ContributeInstallIdentity } from '$lib/ports/contribute'
import { generateInstallKey } from '../../../contracts/fixtures/install-key'
import { installKeyOf } from './install-key'

/** Contribute's identity as it behaves on a server without a key: read, make one when there is none, then keep its id. */
function firstUse() {
  let saved: ReturnType<typeof generateInstallKey> | null = null
  let id: string | null = null
  let made = 0
  const port: ContributeInstallIdentity = {
    async installKey() {
      await Promise.resolve()
      let key = saved
      if (!key) {
        key = generateInstallKey()
        made++
        await Promise.resolve()
        saved = key
      }
      if (id && id !== key.installId) throw new Error('the stored install id does not match the key')
      await Promise.resolve()
      id ??= key.installId
      return key
    },
  } as ContributeInstallIdentity
  return { port, made: () => made }
}

describe('installKeyOf', () => {
  it('makes one key when two callers ask at the same moment on a server without one', async () => {
    const { port, made } = firstUse()
    const [a, b] = await Promise.all([installKeyOf(port), installKeyOf(port)])
    expect(made()).toBe(1)
    expect(a.installId).toBe(b.installId)
    expect((await installKeyOf(port)).installId).toBe(a.installId)
  })

  it('asks again after an answer or a failure, never keeping an old one', async () => {
    let calls = 0
    const key = generateInstallKey()
    const port = {
      installKey: async () => {
        if (++calls === 1) throw new Error('no key directory')
        return key
      },
    } as ContributeInstallIdentity
    await expect(installKeyOf(port)).rejects.toThrow('no key directory')
    expect((await installKeyOf(port)).installId).toBe(key.installId)
    await installKeyOf(port)
    expect(calls).toBe(3)
  })
})
