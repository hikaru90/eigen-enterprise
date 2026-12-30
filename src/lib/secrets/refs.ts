/**
 * How a kept secret is written in text: `secret://<kind>-<id>`. The value itself stays sealed on
 * this server (src/lib/server/secrets/vault.ts); the reference is what chats, transcripts, logs
 * and AI providers see. Shared by the server and the chat's rendering.
 */

export const SECRET_KINDS = [
  'password',
  'api-key',
  'token',
  'private-key',
  'github-token',
  'slack-token',
  'stripe-key',
  'google-key',
  'aws-key',
] as const
export type SecretKind = (typeof SECRET_KINDS)[number]

export const isSecretKind = (value: string): value is SecretKind => (SECRET_KINDS as readonly string[]).includes(value)

const KINDS = SECRET_KINDS.join('|')

/** A kept secret's reference: the id is 12 hex characters. */
export const vaultRefPattern = () => new RegExp(`secret://(${KINDS})-([0-9a-f]{12})(?![0-9a-z])`, 'g')

/** Any reference, also the numbered ones that live for one model call only (llm/secret-shield.ts). */
export const anyRefPattern = () => new RegExp(`secret://(${KINDS})-(?:[0-9a-f]{12}|[0-9]{1,4})(?![0-9a-z])`, 'g')

export const vaultRef = (kind: SecretKind, id: string) => `secret://${kind}-${id}`

export const hasVaultRef = (text: string) => vaultRefPattern().test(text)

/** Text for a place that shows no chips (a chat's title): each reference as dots. */
export const refsAsDots = (text: string) => text.replace(vaultRefPattern(), '••••')
