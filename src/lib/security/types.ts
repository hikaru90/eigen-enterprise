import { z } from 'zod'

/**
 * Settings → Security: read-only checks of this company's own install. Each check has a stable id
 * and a result; "could not check" (unknown) is its own result and never counts as ok. There is no
 * score on purpose: it could promise a safety the checks cannot see.
 */
export const SECURITY_CHECKS = [
  'updates_available',
  'updates_failed',
  'backups_recent',
  'backups_offsite',
  'recovery_code',
  'members_sign_in',
  'members_admins',
  'members_open_join',
  'members_inactive_admins',
  'keys_unused',
  'keys_admin',
  'console_https',
  'certificates',
  'domains_dns',
  'mail_spf',
  'mail_dkim',
  'mail_dmarc',
  'public_sites',
  'public_booking',
  'ledger_intact',
] as const
export type SecurityCheckId = (typeof SECURITY_CHECKS)[number]

/** Lists of what anyone on the internet can open: shown as they are, no verdict. */
export const LISTING_CHECKS: readonly SecurityCheckId[] = ['public_sites', 'public_booking']

export const SECURITY_STATUSES = ['critical', 'attention', 'unknown', 'ok'] as const
export type SecurityStatus = (typeof SECURITY_STATUSES)[number]
export type OpenStatus = 'critical' | 'attention'

export const SECURITY_EVENTS = ['appeared', 'worse', 'changed', 'resolved', 'accepted', 'accept_undone'] as const
export type SecurityEvent = (typeof SECURITY_EVENTS)[number]

export const SECURITY_HREF = '/settings/security'

export const securityStatusSchema = z.object({
  /** When the last complete run ended (ISO); null = never checked. */
  lastCheckedAt: z.string().nullable(),
  running: z.boolean(),
  /** Accepted findings count only under `accepted`. */
  counts: z.object({
    critical: z.number().int(),
    attention: z.number().int(),
    unknown: z.number().int(),
    ok: z.number().int(),
    accepted: z.number().int(),
  }),
  checks: z.array(
    z.object({
      id: z.enum(SECURITY_CHECKS),
      status: z.enum(SECURITY_STATUSES),
      title: z.string(),
      found: z.string(),
      why: z.string(),
      fix: z.string(),
      /** The page that fixes it. */
      href: z.string(),
      /** A list of what is public, not a verdict. */
      listing: z.boolean(),
      /** Since when the finding is open (ISO); null when nothing was found. */
      since: z.string().nullable(),
      items: z.array(z.object({ label: z.string(), detail: z.string().nullable() })),
      accepted: z.object({ at: z.string(), by: z.string().nullable(), note: z.string() }).nullable(),
    }),
  ),
  history: z.array(
    z.object({
      id: z.string(),
      at: z.string(),
      event: z.enum(SECURITY_EVENTS),
      checkId: z.enum(SECURITY_CHECKS),
      title: z.string(),
      status: z.enum(['critical', 'attention']),
      by: z.string().nullable(),
      note: z.string().nullable(),
    }),
  ),
})
export type SecurityView = z.infer<typeof securityStatusSchema>
export type SecurityCheckView = SecurityView['checks'][number]
