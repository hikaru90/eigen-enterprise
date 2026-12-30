import { createHash, createHmac } from 'node:crypto'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { isSecretKind, vaultRef, vaultRefPattern, type SecretKind } from '$lib/secrets/refs'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'
import type { AppDatabase } from '$lib/server/db/context'
import { secretVault } from '$lib/server/db/secret-vault.schema'
import { findSecrets, replaceSecrets, secretValue } from './detect'

/**
 * The secret vault: a password or key found in a text is taken out, sealed in `secret_vault`
 * (AES-256-GCM, a key derived for this purpose only from TENANT_MASTER_KEY; the AAD binds it to its
 * owner and id) and replaced by `secret://<kind>-<id>`. Row level security keeps each row to its
 * owner. Nothing returns a value to a person, an agent or a model: the only way out is openRefs, which
 * the registry calls to fill a tool's own secret field (open-refs.ts).
 *
 * The id is a keyed hash of owner and value, so the same secret gets the same reference every time:
 * a conversation reads the same on every step (prompt cache) and is stored once.
 */

const PURPOSE = 'secret-vault'

export type VaultSeal = {
  id(userId: string, value: string): string
  seal(userId: string, id: string, value: string): string
  open(userId: string, id: string, sealed: string): string
}

export function vaultSeal(masterKey: string | undefined): VaultSeal {
  const k = masterKey?.trim()
  if (!k) throw new Error('TENANT_MASTER_KEY is required to keep a secret')
  const derive = (use: string) => createHash('sha256').update(`${PURPOSE}:${use}:${k}`, 'utf8').digest()
  const sealKey = derive('seal')
  const idKey = derive('id')
  const aad = (userId: string, id: string) => `secret_vault:${userId}:${id}`
  return {
    id: (userId, value) => createHmac('sha256', idKey).update(JSON.stringify([userId, value]), 'utf8').digest('hex').slice(0, 12),
    seal: (userId, id, value) => encryptEnvelope(value, sealKey, aad(userId, id)),
    open: (userId, id, sealed) => decryptEnvelope(sealed, sealKey, aad(userId, id)),
  }
}

export type VaultRow = { id: string; kind: SecretKind; label: string | null; createdAt: Date; lastUsedAt: Date | null }

export type VaultStore = {
  /** Keeps the rows that are not there yet; a given label replaces the stored one. */
  save(userId: string, rows: Array<{ id: string; kind: SecretKind; label: string | null; sealed: string }>): Promise<void>
  list(userId: string): Promise<VaultRow[]>
  /** The sealed values of `ids` that are this person's; marks them used. */
  take(userId: string, ids: string[]): Promise<Map<string, string>>
  remove(userId: string, id: string): Promise<boolean>
}

export type VaultDeps = { seal: () => Promise<VaultSeal>; store: VaultStore }

/** Runs in the owner's own row-security session: the surrounding one when it is theirs, else a new one. */
async function asOwner<T>(userId: string, run: (db: AppDatabase) => Promise<T>): Promise<T> {
  const [{ tenantUserAsyncLocal }, { appDbAsyncLocal, withDbUser }] = await Promise.all([
    import('$lib/server/db/tenant-context'),
    import('$lib/server/db'),
  ])
  const scoped = appDbAsyncLocal.getStore()
  if (scoped && tenantUserAsyncLocal.getStore() === userId) return run(scoped)
  return withDbUser(userId, run)
}

const mine = (userId: string, id: string) => and(eq(secretVault.userId, userId), eq(secretVault.id, id))

export const liveVaultStore: VaultStore = {
  save: (userId, rows) =>
    asOwner(userId, async (db) => {
      await db.insert(secretVault).values(rows.map((r) => ({ ...r, userId }))).onConflictDoNothing()
      for (const r of rows) {
        if (r.label !== null) await db.update(secretVault).set({ label: r.label }).where(mine(userId, r.id))
      }
    }),
  list: (userId) =>
    asOwner(userId, async (db) => {
      const rows = await db
        .select({
          id: secretVault.id,
          kind: secretVault.kind,
          label: secretVault.label,
          createdAt: secretVault.createdAt,
          lastUsedAt: secretVault.lastUsedAt,
        })
        .from(secretVault)
        .where(eq(secretVault.userId, userId))
        .orderBy(desc(secretVault.createdAt))
      return rows.map((r) => {
        if (!isSecretKind(r.kind)) throw new Error(`secret_vault ${r.id} has the unknown kind ${r.kind}`)
        return { ...r, kind: r.kind }
      })
    }),
  take: (userId, ids) =>
    asOwner(userId, async (db) => {
      const rows = await db
        .update(secretVault)
        .set({ lastUsedAt: new Date() })
        .where(and(eq(secretVault.userId, userId), inArray(secretVault.id, ids)))
        .returning({ id: secretVault.id, sealed: secretVault.sealed })
      return new Map(rows.map((r) => [r.id, r.sealed]))
    }),
  remove: (userId, id) =>
    asOwner(userId, async (db) => {
      const rows = await db.delete(secretVault).where(mine(userId, id)).returning({ id: secretVault.id })
      return rows.length > 0
    }),
}

export const liveVaultDeps: VaultDeps = {
  seal: async () => {
    const { env } = await import('$lib/server/env/private-env')
    return vaultSeal(env.TENANT_MASTER_KEY)
  },
  store: liveVaultStore,
}

/**
 * The texts with every secret found in them kept for `userId` and replaced by its reference. Texts
 * without one come back as they are, untouched by key or database. Fails loud when a secret cannot be
 * kept: then nothing is sent.
 *
 * `saved` remembers what this caller already stored: an agent's step sends its whole conversation
 * again, and a secret its owner deleted meanwhile must not come back out of the old messages.
 */
export async function keepSecretsIn(
  userId: string,
  texts: readonly string[],
  deps: VaultDeps = liveVaultDeps,
  saved: Set<string> = new Set(),
): Promise<string[]> {
  const found = texts.map(findSecrets)
  if (found.every((f) => f.length === 0)) return [...texts]
  const seal = await deps.seal()
  const rows = new Map<string, { id: string; kind: SecretKind; label: null; sealed: string }>()
  const out = texts.map((text, i) =>
    replaceSecrets(text, found[i]!, (s) => {
      const value = secretValue(s)
      const id = seal.id(userId, value)
      // One reference per secret, whichever way it was recognised first in this batch.
      const row = rows.get(id) ?? { id, kind: s.kind, label: null, sealed: seal.seal(userId, id, value) }
      rows.set(id, row)
      return vaultRef(row.kind, id)
    }),
  )
  const fresh = [...rows.values()].filter((r) => !saved.has(`${userId}:${r.id}`))
  if (fresh.length > 0) await deps.store.save(userId, fresh)
  for (const r of fresh) saved.add(`${userId}:${r.id}`)
  return out
}

/** Keeps one secret its owner names themself (Settings → Passwords and keys). Returns its reference. */
export async function keepNamedSecret(
  input: { userId: string; label: string; value: string },
  deps: VaultDeps = liveVaultDeps,
): Promise<string> {
  const seal = await deps.seal()
  const id = seal.id(input.userId, input.value)
  const kind = findSecrets(input.value).find((f) => f.value === input.value)?.kind ?? 'password'
  await deps.store.save(input.userId, [{ id, kind, label: input.label, sealed: seal.seal(input.userId, id, input.value) }])
  return vaultRef(kind, id)
}

export const listSecrets = (userId: string, deps: VaultDeps = liveVaultDeps) => deps.store.list(userId)
export const removeSecret = (userId: string, id: string, deps: VaultDeps = liveVaultDeps) => deps.store.remove(userId, id)

/** reference → value for every reference in `texts` that is this person's own. */
export async function openRefs(userId: string, texts: readonly string[], deps: VaultDeps = liveVaultDeps): Promise<Map<string, string>> {
  const refs = new Map<string, string>()
  for (const text of texts) for (const m of text.matchAll(vaultRefPattern())) refs.set(m[0], m[2]!)
  if (refs.size === 0) return new Map()
  const seal = await deps.seal()
  const sealed = await deps.store.take(userId, [...new Set(refs.values())])
  return new Map(
    [...refs].flatMap(([ref, id]) => {
      const s = sealed.get(id)
      return s === undefined ? [] : [[ref, seal.open(userId, id, s)] as const]
    }),
  )
}

