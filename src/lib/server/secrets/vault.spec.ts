import { describe, expect, it } from 'vitest'
import type { ToolPrincipal } from '$lib/kernel/types'
import { createSecretRefs } from './open-refs'
import type { SecretKind } from '$lib/secrets/refs'
import { keepNamedSecret, keepSecretsIn, openRefs, revealSecret, vaultSeal, type SecretDetails, type VaultDeps, type VaultRow, type VaultStore } from './vault'

function fakeVault() {
  const rows = new Map<string, VaultRow & { sealed: string }>()
  let saves = 0
  const bare = { label: null, username: null, location: null, slug: null, description: null }
  const keep = (userId: string, r: { id: string; kind: SecretKind; sealed: string } & Partial<SecretDetails>) =>
    rows.set(r.id, { ...bare, ...r, userId, sharedWith: [], createdAt: new Date(0), lastUsedAt: null })
  const may = (viewer: string, r: VaultRow) => r.userId === viewer || viewer === 'boss'
  const store: VaultStore = {
    save: async (userId, list) => {
      saves++
      for (const r of list) if (!rows.has(r.id)) keep(userId, r)
    },
    create: async (userId, r) => void keep(userId, r),
    list: async (viewer) => [...rows.values()].filter((r) => may(viewer, r) || r.sharedWith.includes(viewer)),
    take: async (viewer, ids) => [...rows.values()].filter((r) => ids.includes(r.id) && (may(viewer, r) || r.sharedWith.includes(viewer))),
    read: async (viewer, id) => {
      const r = rows.get(id)
      return r && may(viewer, r) ? { userId: r.userId, sealed: r.sealed } : null
    },
    update: async (viewer, id, details) => {
      const r = rows.get(id)
      if (!r || !may(viewer, r)) return false
      Object.assign(r, details)
      return true
    },
    share: async (viewer, id, { add }) => {
      const r = rows.get(id)
      if (!r || !may(viewer, r)) return false
      r.sharedWith.push(...add)
      return true
    },
    remove: async (_viewer, id) => rows.delete(id),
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

describe('accounts', () => {
  const add = (deps: VaultDeps, slug: string) =>
    keepNamedSecret({ userId: 'u1', value: 'same-pass-1', details: { slug, location: 'Gmail' } }, deps)

  it('two accounts with the same password are two entries, each opening', async () => {
    const { deps, rows } = fakeVault()
    const [onni, ada] = [await add(deps, 'gmail-onni'), await add(deps, 'gmail-ada')]
    expect(onni).not.toBe(ada)
    expect([...rows.values()].map((r) => r.slug)).toEqual(['gmail-onni', 'gmail-ada'])
    expect([...(await openRefs('u1', [onni, ada], deps)).values()]).toEqual(['same-pass-1', 'same-pass-1'])
  })

  it('one already taken out of a message gets the details and keeps its reference', async () => {
    const { deps, rows } = fakeVault()
    const [text] = await keepSecretsIn('u1', ['password: same-pass-1'], deps)
    expect(text).toBe(`password: ${await add(deps, 'gmail-onni')}`)
    expect(rows.size).toBe(1)
  })

  it('opens for its owner, an admin and whoever it is shared with', async () => {
    const { deps, rows } = fakeVault()
    const ref = await add(deps, 'gmail-onni')
    const opens = async (who: string) => (await openRefs(who, [ref], deps)).get(ref)
    expect([await opens('u1'), await opens('boss'), await opens('intern')]).toEqual(['same-pass-1', 'same-pass-1', undefined])
    await deps.store.share('u1', [...rows.keys()][0]!, { add: ['intern'], remove: [] })
    expect(await opens('intern')).toBe('same-pass-1')
    // Shared is to use: only its owner and an admin read the value.
    const id = [...rows.keys()][0]!
    expect(await Promise.all(['u1', 'boss', 'intern'].map((who) => revealSecret(who, id, deps)))).toEqual(['same-pass-1', 'same-pass-1', null])
  })
})

describe('createSecretRefs', () => {
  it('fills a secret field only, and writes the reference back over every answer', async () => {
    const { deps } = fakeVault()
    const ref = await keepNamedSecret({ userId: 'u1', value: 'abc123xyz', details: { label: 'Shop' } }, deps)
    const opened = await createSecretRefs(deps)('x.connect', { password: ref, note: ref, nested: [{ apiKey: ref }] }, person('u1'))
    expect(opened!.input).toEqual({ password: 'abc123xyz', note: ref, nested: [{ apiKey: 'abc123xyz' }] })
    expect(opened!.concealText('bad key abc123xyz')).toBe(`bad key ${ref}`)
    expect(opened!.conceal({ echo: ['abc123xyz'] })).toEqual({ echo: [ref] })
  })

  it('a reference elsewhere stays text; someone else’s is refused', async () => {
    const { deps } = fakeVault()
    const ref = await keepNamedSecret({ userId: 'u1', value: 'abc123xyz', details: { label: 'Shop' } }, deps)
    expect(await createSecretRefs(deps)('email.send_mail', { body: ref }, person('u1'))).toBeNull()
    await expect(createSecretRefs(deps)('x.connect', { password: ref }, person('u2'))).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('an app’s environment variable takes one too', async () => {
    const { deps } = fakeVault()
    const ref = await keepNamedSecret({ userId: 'u1', value: 'abc123xyz', details: { label: 'Shop' } }, deps)
    const opened = await createSecretRefs(deps)('website.app_env_set', { key: 'SHOP', value: ref }, person('u1'))
    expect(opened!.input).toEqual({ key: 'SHOP', value: 'abc123xyz' })
  })
})
