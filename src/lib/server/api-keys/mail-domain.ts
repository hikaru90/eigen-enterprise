export const INVALID = Symbol('invalid mail domain')

/**
 * A key's sender-domain limit from a request body (Owlery's domain-scoped keys): undefined / null / '' = any
 * domain; otherwise one of the company's sender domains (mail_domains), by name, lower-cased. Anything else
 * is INVALID.
 */
export async function parseMailDomain(raw: unknown): Promise<string | null | typeof INVALID> {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string') return INVALID
  const { emailPlatform } = await import('../../../../modules/email/platform/service')
  const domain = await emailPlatform().store.getDomainByName(raw.trim().toLowerCase())
  return domain ? domain.name : INVALID
}
