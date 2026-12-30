import { createHash, createHmac, randomUUID } from 'node:crypto'
import { and, desc, eq, getTableColumns, inArray, or, sql } from 'drizzle-orm'
import { isSecretKind, vaultRef, vaultRefPattern, type SecretKind } from '$lib/secrets/refs'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'
import type { AppDatabase } from '$lib/server/db/context'
import { secretVault } from '$lib/server/db/secret-vault.schema'
import { findSecrets, replaceSecrets, secretValue } from './detect'

/**
 * The secret vault: a password or key found in a text is taken out, sealed in `secret_vault`
 * (AES-256-GCM, a key derived for this purpose only from TENANT_MASTER_KEY; the AAD binds it to its
 * owner and id) and replaced by `secret://<kind>-<id>`. Its owner, the company's owner and
 * admins, and the people it is shared with can use it; row level security holds that. A value leaves in two ways only: openRefs, which the
 * registry calls to fill a tool's own secret field (open-refs.ts), and revealSecret, for its owner or an
 * admin at their own keyboard. Never to an agent or a model.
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

/** What a person writes about a secret; every field is optional. */
export type SecretDetails = {
  label: string | null
  username: string | null
  /** The website or app it belongs to. */
  location: string | null
  slug: string | null
  description: string | null
}

export type VaultRow = SecretDetails & {
  id: string
  userId: string
  kind: SecretKind
  sharedWith: string[]
  createdAt: Date
  lastUsedAt: Date | null
}

type NewRow = { id: string; kind: SecretKind; sealed: string }

/** Every method acts as `viewerId`: row security and the same rule in the query decide what they reach. */
export type VaultStore = {
  /** Keeps the rows that are not there yet, as `viewerId`'s own. */
  save(viewerId: string, rows: NewRow[]): Promise<void>
  /** Keeps one with its details. */
  create(viewerId: string, row: NewRow & SecretDetails): Promise<void>
  /** Everything they may use: their own, shared with them, and for owner and admins all. */
  list(viewerId: string): Promise<VaultRow[]>
  /** The sealed values of `ids` they may use, with whose each is; marks them used. */
  take(viewerId: string, ids: string[]): Promise<Array<{ id: string; userId: string; sealed: string }>>
  /** The sealed value of one that is their own; owner and admins: any. Not of one only shared with them. */
  read(viewerId: string, id: string): Promise<{ userId: string; sealed: string } | null>
  /** Changes details of one they may change (their own; owner and admins: any). false: none such. */
  update(viewerId: string, id: string, details: Partial<SecretDetails>): Promise<boolean>
  share(viewerId: string, id: string, change: { add: string[]; remove: string[] }): Promise<boolean>
  remove(viewerId: string, id: string): Promise<boolean>
}

export type VaultDeps = { seal: () => Promise<VaultSeal>; store: VaultStore }

/** Runs in the viewer's own row-security session: the surrounding one when it is theirs, else a new one. */
async function asViewer<T>(viewerId: string, run: (db: AppDatabase) => Promise<T>): Promise<T> {
  const [{ tenantUserAsyncLocal }, { appDbAsyncLocal, withDbUser }] = await Promise.all([
    import('$lib/server/db/tenant-context'),
    import('$lib/server/db'),
  ])
  const scoped = appDbAsyncLocal.getStore()
  if (scoped && tenantUserAsyncLocal.getStore() === viewerId) return run(scoped)
  return withDbUser(viewerId, run)
}

const isAdmin = (viewerId: string) => sql`exists (select 1 from "user" u where u.id = ${viewerId} and u.role in ('owner', 'admin'))`
const mayChange = (viewerId: string) => or(eq(secretVault.userId, viewerId), isAdmin(viewerId))
const mayUse = (viewerId: string) => or(mayChange(viewerId), sql`${viewerId} = any(${secretVault.sharedWith})`)

/** Two of one person's secrets never have the same short name. */
export class SlugTakenError extends Error {
  constructor(readonly slug: string) {
    super(`The short name ${slug} is taken: another of this person's passwords and keys has it.`)
    this.name = 'SlugTakenError'
  }
}

async function slugFree<T>(slug: string | null | undefined, write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err) {
    for (let e: unknown = err; e instanceof Error; e = e.cause) {
      const pg = e as { code?: unknown; constraint_name?: unknown }
      if (slug && pg.code === '23505' && pg.constraint_name === 'secret_vault_slug_idx') throw new SlugTakenError(slug)
    }
    throw err
  }
}

/** User ids as one text parameter (they hold no comma: secret-tools.ts checks them). */
const idArray = (ids: string[]) => sql`string_to_array(${ids.join(',')}, ',')`

export const liveVaultStore: VaultStore = {
  save: (viewerId, rows) =>
    asViewer(viewerId, async (db) => {
      await db.insert(secretVault).values(rows.map((r) => ({ ...r, userId: viewerId }))).onConflictDoNothing()
    }),
  create: (viewerId, row) =>
    slugFree(row.slug, () =>
      asViewer(viewerId, async (db) => {
        await db.insert(secretVault).values({ ...row, userId: viewerId })
      }),
    ),
  list: (viewerId) =>
    asViewer(viewerId, async (db) => {
      const { sealed: _sealed, ...columns } = getTableColumns(secretVault)
      const rows = await db.select(columns).from(secretVault).where(mayUse(viewerId)).orderBy(desc(secretVault.createdAt))
      return rows.map((r) => {
        if (!isSecretKind(r.kind)) throw new Error(`secret_vault ${r.id} has the unknown kind ${r.kind}`)
        return { ...r, kind: r.kind }
      })
    }),
  take: async (viewerId, ids) => {
    const rows = await asViewer(viewerId, (db) =>
      db
        .select({ id: secretVault.id, userId: secretVault.userId, sealed: secretVault.sealed })
        .from(secretVault)
        .where(and(inArray(secretVault.id, ids), mayUse(viewerId))),
    )
    if (rows.length > 0) {
      // Someone it is shared with may not change the row: the time of use is the server's own note.
      const { authDb } = await import('$lib/server/db/auth-db')
      await authDb.update(secretVault).set({ lastUsedAt: new Date() }).where(inArray(secretVault.id, rows.map((r) => r.id)))
    }
    return rows
  },
  read: (viewerId, id) =>
    asViewer(viewerId, async (db) => {
      const [row] = await db
        .select({ userId: secretVault.userId, sealed: secretVault.sealed })
        .from(secretVault)
        .where(and(eq(secretVault.id, id), mayChange(viewerId)))
      return row ?? null
    }),
  update: (viewerId, id, details) =>
    slugFree(details.slug, () =>
      asViewer(viewerId, async (db) => {
        const rows = await db.update(secretVault).set(details).where(and(eq(secretVault.id, id), mayChange(viewerId))).returning({ id: secretVault.id })
        return rows.length > 0
      }),
    ),
  share: (viewerId, id, { add, remove }) =>
    asViewer(viewerId, async (db) => {
      const sharedWith = sql`array(select distinct p from unnest(${secretVault.sharedWith} || ${idArray(add)}) p where p <> all(${idArray(remove)}))`
      const rows = await db.update(secretVault).set({ sharedWith }).where(and(eq(secretVault.id, id), mayChange(viewerId))).returning({ id: secretVault.id })
      return rows.length > 0
    }),
  remove: (viewerId, id) =>
    asViewer(viewerId, async (db) => {
      const rows = await db.delete(secretVault).where(and(eq(secretVault.id, id), mayChange(viewerId))).returning({ id: secretVault.id })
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
  const rows = new Map<string, NewRow>()
  const out = texts.map((text, i) =>
    replaceSecrets(text, found[i]!, (s) => {
      const value = secretValue(s)
      const id = seal.id(userId, value)
      // One reference per secret, whichever way it was recognised first in this batch.
      const row = rows.get(id) ?? { id, kind: s.kind, sealed: seal.seal(userId, id, value) }
      rows.set(id, row)
      return vaultRef(row.kind, id)
    }),
  )
  const fresh = [...rows.values()].filter((r) => !saved.has(`${userId}:${r.id}`))
  if (fresh.length > 0) await deps.store.save(userId, fresh)
  for (const r of fresh) saved.add(`${userId}:${r.id}`)
  return out
}

const NO_DETAILS: SecretDetails = { label: null, username: null, location: null, slug: null, description: null }
const isBare = (row: SecretDetails) => Object.keys(NO_DETAILS).every((k) => row[k as keyof SecretDetails] === null)

/**
 * Keeps one secret a person adds themself (Settings → Passwords and keys). Returns its reference. One
 * already taken out of a text gets the details; the same password for a second account is a second entry.
 */
export async function keepNamedSecret(
  input: { userId: string; value: string; details: Partial<SecretDetails> },
  deps: VaultDeps = liveVaultDeps,
): Promise<string> {
  const { userId, value } = input
  const details = { ...NO_DETAILS, ...input.details }
  const seal = await deps.seal()
  const id = seal.id(userId, value)
  const existing = (await deps.store.list(userId)).find((r) => r.id === id)
  if (existing && isBare(existing)) {
    await deps.store.update(userId, id, details)
    return vaultRef(existing.kind, id)
  }
  const kind = findSecrets(value).find((f) => f.value === value)?.kind ?? 'password'
  const newId = existing ? seal.id(userId, `${randomUUID()}:${value}`) : id
  await deps.store.create(userId, { id: newId, kind, sealed: seal.seal(userId, newId, value), ...details })
  return vaultRef(kind, newId)
}

/** One secret's value for its owner or an admin to read; null when it is neither theirs nor there. */
export async function revealSecret(viewerId: string, id: string, deps: VaultDeps = liveVaultDeps): Promise<string | null> {
  const row = await deps.store.read(viewerId, id)
  return row && (await deps.seal()).open(row.userId, id, row.sealed)
}

/** The company's people and AI co-workers as `viewerId` may see them (privacy mode leaves hidden ones out). */
export async function peopleFor(viewerId: string): Promise<Array<{ id: string; name: string; admin: boolean }>> {
  const [{ authDb }, { user }, { isAdminRole }, { privacyFor }] = await Promise.all([
    import('$lib/server/db/auth-db'),
    import('$lib/server/db/auth.schema'),
    import('$lib/server/auth/roles'),
    import('$lib/server/privacy/live'),
  ])
  const [privacy, rows] = await Promise.all([
    privacyFor(viewerId),
    authDb.select({ id: user.id, name: user.name, email: user.email, role: user.role }).from(user).orderBy(user.name),
  ])
  return privacy.visiblePeople(rows).map((p) => ({ id: p.id, name: privacy.displayName(p), admin: isAdminRole(p.role) }))
}

/** reference → value for every reference in `texts` that this person may use. */
export async function openRefs(userId: string, texts: readonly string[], deps: VaultDeps = liveVaultDeps): Promise<Map<string, string>> {
  const refs = new Map<string, string>()
  for (const text of texts) for (const m of text.matchAll(vaultRefPattern())) refs.set(m[0], m[2]!)
  if (refs.size === 0) return new Map()
  const seal = await deps.seal()
  const rows = new Map((await deps.store.take(userId, [...new Set(refs.values())])).map((r) => [r.id, r]))
  return new Map(
    [...refs].flatMap(([ref, id]) => {
      const row = rows.get(id)
      return row === undefined ? [] : [[ref, seal.open(row.userId, id, row.sealed)] as const]
    }),
  )
}

