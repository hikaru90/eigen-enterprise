import { createHash } from 'node:crypto'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'

/**
 * Sealing for OAuth grant tokens (plan/phase-seo-modules.md S5), the way calendar sealed its own:
 * AES-256-GCM (`envelope.ts`) with a key derived for this purpose only from the instance
 * TENANT_MASTER_KEY, so background work can open it without a person's session. The AAD binds a
 * value to its grant row and column: a sealed token can't be moved to another grant.
 */

const PURPOSE = 'host-oauth-grant-token'

export type GrantColumn = 'refresh' | 'access'

export type GrantSeal = {
  seal(value: string, grantId: string, column: GrantColumn): string
  open(sealed: string, grantId: string, column: GrantColumn): string
}

export function grantSeal(masterKey: string | undefined): GrantSeal {
  const k = masterKey?.trim()
  if (!k) throw new Error('TENANT_MASTER_KEY is required to store an OAuth grant')
  const key = createHash('sha256').update(`${PURPOSE}:${k}`, 'utf8').digest()
  const aad = (id: string, column: GrantColumn) => `oauth_grants:${id}:${column}`
  return {
    seal: (value, id, column) => encryptEnvelope(value, key, aad(id, column)),
    open: (sealed, id, column) => decryptEnvelope(sealed, key, aad(id, column)),
  }
}

/**
 * Sealing for the client secret an admin pastes in Settings → Sign-in apps (table oauth_app): the
 * same envelope with its own purpose-derived key; the AAD binds it to its provider's row.
 */
const APP_PURPOSE = 'host-oauth-app-client-secret'

export type AppSeal = {
  seal(secret: string, provider: string): string
  open(sealed: string, provider: string): string
}

export function appSeal(masterKey: string | undefined): AppSeal {
  const k = masterKey?.trim()
  if (!k) throw new Error('TENANT_MASTER_KEY is required to store a sign-in app’s client secret')
  const key = createHash('sha256').update(`${APP_PURPOSE}:${k}`, 'utf8').digest()
  const aad = (provider: string) => `oauth_app:${provider}:client_secret`
  return {
    seal: (secret, provider) => encryptEnvelope(secret, key, aad(provider)),
    open: (sealed, provider) => decryptEnvelope(sealed, key, aad(provider)),
  }
}
