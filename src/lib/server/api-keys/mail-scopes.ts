/**
 * What an API key may do with the company's mail — the one read every mail API shares (/api/mail/send,
 * /api/mail/analytics, /api/mail/campaigns and Owlery's /api/v1/*):
 * - `mailSend`   "Can send mail" (Email › API; an app's injected key has only this) — Owlery's SENDING.
 * - `mailManage` "Can manage mail" (Settings › API keys; only the owner or an admin ticks it) — Owlery's FULL:
 *                contact books, contacts, domains, campaigns.
 * - `mailDomain` the one sender domain the key is limited to (Owlery's domain-scoped keys); null = any.
 */
export type MailKeyScopes = { mailSend: boolean; mailManage: boolean; mailDomain: string | null }

/** The active key's mail scopes; null for an unknown or revoked key. */
export async function mailKeyScopes(keyId: string): Promise<MailKeyScopes | null> {
  const [{ and, eq }, { getDb }, { userApiKey }] = await Promise.all([
    import('drizzle-orm'),
    import('$lib/server/db'),
    import('$lib/server/db/schema'),
  ])
  const [row] = await getDb()
    .select({ mailSend: userApiKey.mailSend, mailManage: userApiKey.mailManage, mailDomain: userApiKey.mailDomain })
    .from(userApiKey)
    .where(and(eq(userApiKey.id, keyId), eq(userApiKey.isActive, true)))
    .limit(1)
  return row ? { mailSend: row.mailSend === true, mailManage: row.mailManage === true, mailDomain: row.mailDomain ?? null } : null
}

/** The domain part of an address, lower-cased (structure, not meaning). */
export function addressDomain(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).trim().toLowerCase()
}

/**
 * May a key limited to `onlyDomain` (null = any) use `from`? A limited key must name its From: the company's
 * default sender may be on another domain (closed, never wider).
 */
export function fromAllowed(onlyDomain: string | null, from: string | null | undefined): boolean {
  if (!onlyDomain) return true
  return !!from && addressDomain(from) === onlyDomain.toLowerCase()
}

/** Is the sender domain `name` within a key limited to `onlyDomain` (null = any)? */
export function domainAllowed(onlyDomain: string | null, name: string): boolean {
  return !onlyDomain || name.trim().toLowerCase() === onlyDomain.toLowerCase()
}
