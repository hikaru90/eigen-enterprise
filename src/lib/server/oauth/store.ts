import type { OAuthProviderId } from './providers'

/** One module's stored access to one account of one owner (oauth_grants). Tokens are sealed. */
export type GrantRow = {
  id: string
  moduleId: string
  /** Whose account it is: a member id (the module decides whose; the host only keys by it). */
  ownerId: string
  provider: OAuthProviderId
  /** Everything granted, identity scopes included (refresh asks for exactly these). */
  scopes: string[]
  accountEmail: string | null
  refreshTokenSealed: string
  accessTokenSealed: string | null
  accessExpiresAt: Date | null
  createdAt: Date
  updatedAt: Date
  /** The way it was signed in (plan/phase-connect-relay.md §4): refresh goes the same way, never the other. */
  via: GrantVia
}

/** own: the company's own app · relay: the makers' sign-in relay. */
export type GrantVia = 'own' | 'relay'

export type GrantTokenPatch = Pick<GrantRow, 'accessTokenSealed' | 'accessExpiresAt' | 'updatedAt'> & { refreshTokenSealed?: string }

/** A sign-in in flight (ten minutes): state → module, owner, provider, scopes, PKCE verifier, where it returns. */
export type StateRow = {
  state: string
  moduleId: string
  ownerId: string
  provider: OAuthProviderId
  scopes: string[]
  codeVerifier: string
  redirectUri: string
  returnTo: string
  expiresAt: Date
  /** Which callback may finish it: own = the provider's answer, relay = the relay's handoff (codeVerifier is then unused, ''). */
  via: GrantVia
}

export type OAuthStore = {
  grant(moduleId: string, ownerId: string, provider: OAuthProviderId): Promise<GrantRow | null>
  /**
   * Inserts the grant, or replaces the tokens, scopes and address of the module's grant for that
   * owner and provider (a reconnect, which keeps id and createdAt); returns the stored row.
   */
  saveGrant(row: GrantRow): Promise<GrantRow>
  /** Inserts only when the module has no grant for that owner and provider; true when inserted. */
  insertGrantIfAbsent(row: GrantRow): Promise<boolean>
  updateGrantTokens(id: string, patch: GrantTokenPatch): Promise<void>
  /** True when a grant was deleted. */
  deleteGrant(moduleId: string, ownerId: string, provider: OAuthProviderId): Promise<boolean>
  putState(row: StateRow): Promise<void>
  /** Takes (deletes) a state once; null when unknown or expired. */
  takeState(state: string, now: Date): Promise<StateRow | null>
}

const key = (m: string, o: string, p: string) => `${m}\u0000${o}\u0000${p}`

/** In-memory OAuthStore for unit tests. */
export function memoryOAuthStore(): OAuthStore & { grants: Map<string, GrantRow>; states: Map<string, StateRow> } {
  const grants = new Map<string, GrantRow>()
  const states = new Map<string, StateRow>()
  const find = (m: string, o: string, p: string) => [...grants.values()].find((g) => key(g.moduleId, g.ownerId, g.provider) === key(m, o, p)) ?? null
  return {
    grants,
    states,
    async grant(moduleId, ownerId, provider) {
      return find(moduleId, ownerId, provider)
    },
    async saveGrant(row) {
      const existing = find(row.moduleId, row.ownerId, row.provider)
      const stored = existing ? { ...row, id: existing.id, createdAt: existing.createdAt } : row
      grants.set(stored.id, stored)
      return stored
    },
    async insertGrantIfAbsent(row) {
      if (find(row.moduleId, row.ownerId, row.provider) || grants.has(row.id)) return false
      grants.set(row.id, row)
      return true
    },
    async updateGrantTokens(id, patch) {
      const g = grants.get(id)
      if (!g) throw new Error(`oauth grant ${id} not found`)
      grants.set(id, { ...g, ...patch })
    },
    async deleteGrant(moduleId, ownerId, provider) {
      const g = find(moduleId, ownerId, provider)
      if (!g) return false
      grants.delete(g.id)
      return true
    },
    async putState(row) {
      states.set(row.state, row)
    },
    async takeState(state, now) {
      const row = states.get(state)
      states.delete(state)
      return row && row.expiresAt > now ? row : null
    },
  }
}
