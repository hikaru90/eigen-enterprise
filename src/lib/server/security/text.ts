import type { CheckItem } from './checks'
import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import type { SecurityCheckId } from '$lib/security/types'

/**
 * The sentences of the security checks, in the reader's language: what was found (per result code),
 * why it matters, what to do, and the page that fixes it. A code without a sentence fails loud.
 */
type In = { locale: Locale }
type Params = Record<string, string | number>
type Text = {
  href: string
  title: (o: In) => string
  why: (o: In) => string
  fix: (o: In) => string
  found: Record<string, (p: Params, o: In) => string>
}

/** Each message names its own parameters; the check that answers a code gives them (text.spec.ts runs every one). */
const msg = (f: unknown) => f as (p: Params, o: In) => string
const plain = (f: unknown) => (o: In) => (f as (p: object, o: In) => string)({}, o)

const TEXT: Record<SecurityCheckId, Text> = {
  updates_available: {
    href: '/settings/updates',
    title: plain(m.security_updates_available_title),
    why: plain(m.security_updates_available_why),
    fix: plain(m.security_updates_available_fix),
    found: {
      ok: msg(m.security_updates_available_ok),
      found: msg(m.security_updates_available_found),
    },
  },
  updates_failed: {
    href: '/settings/updates',
    title: plain(m.security_updates_failed_title),
    why: plain(m.security_updates_failed_why),
    fix: plain(m.security_updates_failed_fix),
    found: {
      ok: msg(m.security_updates_failed_ok),
      found: msg(m.security_updates_failed_found),
      rolled_back: msg(m.security_updates_failed_rolled_back),
    },
  },
  backups_recent: {
    href: '/settings/backups',
    title: plain(m.security_backups_recent_title),
    why: plain(m.security_backups_recent_why),
    fix: plain(m.security_backups_recent_fix),
    found: {
      ok: msg(m.security_backups_recent_ok),
      unconfigured: msg(m.security_backups_recent_unconfigured),
      first_pending: msg(m.security_backups_recent_first_pending),
      never: msg(m.security_backups_recent_never),
      stale: msg(m.security_backups_recent_stale),
      late: msg(m.security_backups_recent_late),
    },
  },
  backups_offsite: {
    href: '/settings/backups',
    title: plain(m.security_backups_offsite_title),
    why: plain(m.security_backups_offsite_why),
    fix: plain(m.security_backups_offsite_fix),
    found: {
      ok: msg(m.security_backups_offsite_ok),
      found: msg(m.security_backups_offsite_found),
    },
  },
  recovery_code: {
    href: '/settings/backups',
    title: plain(m.security_recovery_code_title),
    why: plain(m.security_recovery_code_why),
    fix: plain(m.security_recovery_code_fix),
    found: {
      ok: msg(m.security_recovery_code_ok),
      found: msg(m.security_recovery_code_found),
    },
  },
  members_sign_in: {
    href: '/settings/members',
    title: plain(m.security_members_sign_in_title),
    why: plain(m.security_members_sign_in_why),
    fix: plain(m.security_members_sign_in_fix),
    found: {
      ok: msg(m.security_members_sign_in_ok),
      found: msg(m.security_members_sign_in_found),
    },
  },
  members_admins: {
    href: '/settings/members',
    title: plain(m.security_members_admins_title),
    why: plain(m.security_members_admins_why),
    fix: plain(m.security_members_admins_fix),
    found: {
      ok: msg(m.security_members_admins_ok),
      only_one: msg(m.security_members_admins_only_one),
      many: msg(m.security_members_admins_many),
    },
  },
  members_open_join: {
    href: '/settings/members',
    title: plain(m.security_members_open_join_title),
    why: plain(m.security_members_open_join_why),
    fix: plain(m.security_members_open_join_fix),
    found: {
      ok: msg(m.security_members_open_join_ok),
      found: msg(m.security_members_open_join_found),
    },
  },
  members_inactive_admins: {
    href: '/settings/members',
    title: plain(m.security_members_inactive_admins_title),
    why: plain(m.security_members_inactive_admins_why),
    fix: plain(m.security_members_inactive_admins_fix),
    found: {
      ok: msg(m.security_members_inactive_admins_ok),
      found: msg(m.security_members_inactive_admins_found),
    },
  },
  keys_unused: {
    href: '/settings/api-keys',
    title: plain(m.security_keys_unused_title),
    why: plain(m.security_keys_unused_why),
    fix: plain(m.security_keys_unused_fix),
    found: {
      ok: msg(m.security_keys_unused_ok),
      found: msg(m.security_keys_unused_found),
    },
  },
  keys_admin: {
    href: '/settings/api-keys',
    title: plain(m.security_keys_admin_title),
    why: plain(m.security_keys_admin_why),
    fix: plain(m.security_keys_admin_fix),
    found: {
      ok: msg(m.security_keys_admin_ok),
      found: msg(m.security_keys_admin_found),
    },
  },
  console_https: {
    href: '/settings/domains',
    title: plain(m.security_console_https_title),
    why: plain(m.security_console_https_why),
    fix: plain(m.security_console_https_fix),
    found: {
      ok: msg(m.security_console_https_ok),
      found: msg(m.security_console_https_found),
    },
  },
  certificates: {
    href: '/settings/domains',
    title: plain(m.security_certificates_title),
    why: plain(m.security_certificates_why),
    fix: plain(m.security_certificates_fix),
    found: {
      ok: msg(m.security_certificates_ok),
      found: msg(m.security_certificates_found),
    },
  },
  domains_dns: {
    href: '/settings/domains',
    title: plain(m.security_domains_dns_title),
    why: plain(m.security_domains_dns_why),
    fix: plain(m.security_domains_dns_fix),
    found: {
      ok: msg(m.security_domains_dns_ok),
      found: msg(m.security_domains_dns_found),
    },
  },
  mail_spf: {
    href: '/settings/domains',
    title: plain(m.security_mail_spf_title),
    why: plain(m.security_mail_spf_why),
    fix: plain(m.security_mail_spf_fix),
    found: {
      ok: msg(m.security_mail_spf_ok),
      found: msg(m.security_mail_spf_found),
    },
  },
  mail_dkim: {
    href: '/settings/domains',
    title: plain(m.security_mail_dkim_title),
    why: plain(m.security_mail_dkim_why),
    fix: plain(m.security_mail_dkim_fix),
    found: {
      ok: msg(m.security_mail_dkim_ok),
      found: msg(m.security_mail_dkim_found),
    },
  },
  mail_dmarc: {
    href: '/settings/domains',
    title: plain(m.security_mail_dmarc_title),
    why: plain(m.security_mail_dmarc_why),
    fix: plain(m.security_mail_dmarc_fix),
    found: {
      ok: msg(m.security_mail_dmarc_ok),
      found: msg(m.security_mail_dmarc_found),
    },
  },
  public_sites: {
    href: '/settings/domains',
    title: plain(m.security_public_sites_title),
    why: plain(m.security_public_sites_why),
    fix: plain(m.security_public_sites_fix),
    found: {
      ok: msg(m.security_public_sites_ok),
      listed: msg(m.security_public_sites_listed),
    },
  },
  public_booking: {
    href: '/m/calendar/booking',
    title: plain(m.security_public_booking_title),
    why: plain(m.security_public_booking_why),
    fix: plain(m.security_public_booking_fix),
    found: {
      ok: msg(m.security_public_booking_ok),
      listed: msg(m.security_public_booking_listed),
    },
  },
  ledger_intact: {
    href: '/settings/security',
    title: plain(m.security_ledger_intact_title),
    why: plain(m.security_ledger_intact_why),
    fix: plain(m.security_ledger_intact_fix),
    found: {
      ok: msg(m.security_ledger_intact_ok),
      found: msg(m.security_ledger_intact_found),
    },
  },
}

const ITEM: Record<NonNullable<CheckItem['code']>, (p: Params, o: In) => string> = {
  last_seen: msg(m.security_item_last_seen),
  last_used: msg(m.security_item_last_used),
  never_used: msg(m.security_item_never_used),
  valid_until: msg(m.security_item_valid_until),
  cert_expired: msg(m.security_item_cert_expired),
  cert_failing: msg(m.security_item_cert_failing),
  cert_pending: msg(m.security_item_cert_pending),
  dns_missing: msg(m.security_item_dns_missing),
  dns_wrong: msg(m.security_item_dns_wrong),
}

/** The sentences already name the version. */
const ITEMS_IN_SENTENCE: readonly SecurityCheckId[] = ['updates_available', 'updates_failed']

const day = (iso: string, locale: Locale) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso))

export const checkTitle = (id: SecurityCheckId, locale: Locale) => TEXT[id].title({ locale })

export function checkFound(id: SecurityCheckId, code: string, params: Params, locale: Locale): string {
  const found = TEXT[id].found[code]
  if (!found) throw new Error(`No sentence for the security check ${id} with the result "${code}"`)
  return found(typeof params.date === 'string' ? { ...params, date: day(params.date, locale) } : params, { locale })
}

export function checkText(c: { checkId: SecurityCheckId; code: string; params: Params; items: CheckItem[]; openStatus: string | null }, locale: Locale) {
  const t = TEXT[c.checkId]
  const o = { locale }
  return {
    title: t.title(o),
    why: t.why(o),
    fix: t.fix(o),
    href: t.href,
    found:
      c.code === 'unknown'
        ? c.openStatus
          ? m.security_unknown_still_open({}, o)
          : m.security_unknown_found({}, o)
        : checkFound(c.checkId, c.code, c.params, locale),
    items: ITEMS_IN_SENTENCE.includes(c.checkId)
      ? []
      : c.items.map((i) => ({ label: i.label, detail: i.code ? ITEM[i.code](i.at ? { date: day(i.at, locale) } : {}, o) : null })),
  }
}
