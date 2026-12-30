import { describe, expect, it } from 'vitest'
import type { ToolPrincipal } from '$lib/kernel/types'
import { createSecretRefs } from './open-refs'
import { keepNamedSecret, keepSecretsIn, openRefs, vaultSeal, type VaultDeps, type VaultStore } from './vault'

function fakeVault() {
  const rows = new Map<string, { label: string | null; sealed: string }>()
  let saves = 0
  const store: VaultStore = {
    save: async (userId, list) => {
      saves++
      for (const r of list) {
        const old = rows.get(`${userId}:${r.id}`)
        rows.set(`${userId}:${r.id}`, { sealed: old?.sealed ?? r.sealed, label: r.label ?? old?.label ?? null })
      }
    },
    list: async () => [],
    take: async (userId, ids) => new Map(ids.flatMap((id) => (rows.has(`${userId}:${id}`) ? [[id, rows.get(`${userId}:${id}`)!.sealed] as const] : []))),
    remove: async (userId, id) => rows.delete(`${userId}:${id}`),
  }
  const seal = vaultSeal('a-master-key-for-tests')
  const deps: VaultDeps = { seal: async () => seal, store }
  return { deps, rows, seal, saves: () => saves }
}

const person = (id: string): ToolPrincipal => ({ id, kind: 'human', roles: ['member'] })

describe('the secret vault', () => {
  it('keeps a secret sealed and leaves only its reference in the text', async () => {
    const { deps, rows } = fakeVault()
    const [text] = await keepSecretsIn('u1', ['Shop login, password: Sommer2026! thanks'], deps)
    expect(text).toMatch(/^Shop login, password: secret:\/\/password-[0-9a-f]{12} thanks$/)
    expect(JSON.stringify([...rows])).not.toContain('Sommer2026')
    const ref = text!.match(/secret:\/\/\S+/)![0]
    expect((await openRefs('u1', [ref], deps)).get(ref)).toBe('Sommer2026!')
  })

  it('the same secret has the same reference; another person’s is another and does not open', async () => {
    const { deps } = fakeVault()
    const [a, b] = await keepSecretsIn('u1', ['password: abc123xyz', 'again password: abc123xyz'], deps)
    const ref = a!.slice('password: '.length)
    expect(b).toBe(`again password: ${ref}`)
    expect((await keepSecretsIn('u2', ['password: abc123xyz'], deps))[0]).not.toContain(ref)
    expect((await openRefs('u2', [ref], deps)).size).toBe(0)
  })

  it('a sealed value does not open under another owner or id', () => {
    const { seal } = fakeVault()
    const id = seal.id('u1', 'abc123xyz')
    const sealed = seal.seal('u1', id, 'abc123xyz')
    expect(() => seal.open('u2', id, sealed)).toThrow()
    expect(() => seal.open('u1', '0123456789ab', sealed)).toThrow()
  })

  it('text without a secret touches neither key nor database', async () => {
    const deps = { seal: () => Promise.reject(new Error('no key')), store: {} as VaultStore }
    expect(await keepSecretsIn('u1', ['hello'], deps)).toEqual(['hello'])
  })

  it('a secret deleted meanwhile does not come back out of an old message', async () => {
    const v = fakeVault()
    const saved = new Set<string>()
    await keepSecretsIn('u1', ['password: abc123xyz'], v.deps, saved)
    v.rows.clear()
    const [text] = await keepSecretsIn('u1', ['password: abc123xyz'], v.deps, saved)
    expect(text).not.toContain('abc123xyz')
    expect(v.saves()).toBe(1)
  })
})

describe('createSecretRefs', () => {
  it('fills a secret field only, and writes the reference back over every answer', async () => {
    const { deps } = fakeVault()
    const ref = await keepNamedSecret({ userId: 'u1', label: 'Shop', value: 'abc123xyz' }, deps)
    const opened = await createSecretRefs(deps)('x.connect', { password: ref, note: ref, nested: [{ apiKey: ref }] }, person('u1'))
    expect(opened!.input).toEqual({ password: 'abc123xyz', note: ref, nested: [{ apiKey: 'abc123xyz' }] })
    expect(opened!.concealText('bad key abc123xyz')).toBe(`bad key ${ref}`)
    expect(opened!.conceal({ echo: ['abc123xyz'] })).toEqual({ echo: [ref] })
  })

  it('a reference elsewhere stays text; someone else’s is refused', async () => {
    const { deps } = fakeVault()
    const ref = await keepNamedSecret({ userId: 'u1', label: 'Shop', value: 'abc123xyz' }, deps)
    expect(await createSecretRefs(deps)('email.send_mail', { body: ref }, person('u1'))).toBeNull()
    await expect(createSecretRefs(deps)('x.connect', { password: ref }, person('u2'))).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('an app’s environment variable takes one too', async () => {
    const { deps } = fakeVault()
    const ref = await keepNamedSecret({ userId: 'u1', label: 'Shop', value: 'abc123xyz' }, deps)
    const opened = await createSecretRefs(deps)('website.app_env_set', { key: 'SHOP', value: ref }, person('u1'))
    expect(opened!.input).toEqual({ key: 'SHOP', value: 'abc123xyz' })
  })
})
