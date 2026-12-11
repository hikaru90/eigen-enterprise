import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/**
 * Sealing for pasted GitHub tokens (plan/github-drive.md §1): AES-256-GCM with a key derived for
 * this purpose only from the instance TENANT_MASTER_KEY, the AAD bound to the token's row id, so a
 * sealed value can't be moved to another row.
 *
 * Live, the key comes from the host (`keysOf(ctx).legacyKey(TOKEN_KEY_PURPOSE)`, live.ts: the same
 * derivation as tokenSealKey, which the module never sees the master key for). The envelope is the
 * core's format (src/lib/server/crypto/envelope.ts: `{"v":1,"iv","tag","data"}`, base64), byte for
 * byte, so every token sealed before the module moved onto the SDK still opens.
 */

/** The key purpose (the host derives sha256(`repo-source-token:<master key>`)). */
export const TOKEN_KEY_PURPOSE = 'repo-source-token'

/** The same derivation from a given master key (tests; the live key comes from the host). */
export function tokenSealKey(masterKey: string | undefined): Uint8Array {
  const k = masterKey?.trim()
  if (!k) throw new Error('TENANT_MASTER_KEY is required to store a GitHub token')
  return createHash('sha256').update(`${TOKEN_KEY_PURPOSE}:${k}`, 'utf8').digest()
}

const ALGO = 'aes-256-gcm'
const IV_BYTES = 12
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

export function sealToken(token: string, key: Uint8Array, tokenId: string): string {
  if (key.length !== 32) throw new Error('Envelope key must be 32 bytes')
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGO, key, iv)
  cipher.setAAD(Buffer.from(tokenId, 'utf8'))
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return JSON.stringify({ v: 1, iv: b64(iv), tag: b64(cipher.getAuthTag()), data: b64(encrypted) })
}

export function unsealToken(sealed: string, key: Uint8Array, tokenId: string): string {
  if (key.length !== 32) throw new Error('Envelope key must be 32 bytes')
  const parsed = JSON.parse(sealed) as { v?: unknown; iv?: unknown; tag?: unknown; data?: unknown }
  // `data` may be "" (empty plaintext); only iv/tag must be non-empty.
  if (parsed.v !== 1 || typeof parsed.iv !== 'string' || !parsed.iv || typeof parsed.tag !== 'string' || !parsed.tag || typeof parsed.data !== 'string')
    throw new Error('Invalid encrypted envelope payload')
  const decipher = createDecipheriv(ALGO, key, Buffer.from(parsed.iv, 'base64'))
  decipher.setAAD(Buffer.from(tokenId, 'utf8'))
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(parsed.data, 'base64')), decipher.final()]).toString('utf8')
}

/** What the page may show of a token: its last four characters. */
export function last4(token: string): string {
  return token.slice(-4)
}
