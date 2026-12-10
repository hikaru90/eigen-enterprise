import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'

/**
 * The signing secret of a webhook endpoint (Owlery's generateSecret / signBody). At rest it is sealed with a
 * key derived from TENANT_MASTER_KEY, AAD-bound to this purpose (like the Amazon SES secret,
 * modules/email/owlery/store.ts); it is unsealed in memory to sign a delivery, and shown only to a person
 * (email.webhook_secret_reveal, human only).
 */

export const WEBHOOK_SECRET_AAD = 'mail-webhook-signing-secret'

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('hex')}`
}

export function webhookSealKey(masterKey: string): Buffer {
  if (!masterKey.trim()) throw new Error('TENANT_MASTER_KEY is required to seal a webhook signing secret')
  return createHash('sha256').update(`${WEBHOOK_SECRET_AAD}:${masterKey.trim()}`, 'utf8').digest()
}

export function sealWebhookSecret(secret: string, key: Buffer): string {
  return encryptEnvelope(secret, key, WEBHOOK_SECRET_AAD)
}

export function unsealWebhookSecret(sealed: string, key: Buffer): string {
  return decryptEnvelope(sealed, key, WEBHOOK_SECRET_AAD)
}

/** `v1=<hex HMAC-SHA256 of "<timestamp>.<body>">`, the X-Eigen-Signature header. */
export function signWebhookBody(secret: string, timestamp: string, body: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
}

/** What a receiver does with the headers (documented on the Webhooks page; used by the specs). */
export function verifyWebhookSignature(secret: string, timestamp: string, body: string, signature: string): boolean {
  const expected = Buffer.from(signWebhookBody(secret, timestamp, body))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
