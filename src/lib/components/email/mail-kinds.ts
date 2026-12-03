/**
 * The three kinds of mail (Contribute d7080d17; owner 2026-11-16: "those are the 3 pillars of mailings. and they
 * have real life and legal consequences and differentiations"). The Email area is grouped by them; each tab says
 * in one line what it holds, and the info pop-over (mail-kinds-info.svelte) states the rules in plain words.
 * Every rule here describes what the product does today (mailbox privacy: mailboxes page; one-click unsubscribe
 * headers and the {{ unsubscribe_url }} variable: modules/email/platform/flows/service.ts; the suppression list:
 * modules/email/platform/suppression.ts) or what the law asks of the sender.
 */
import { m } from '$lib/paraglide/messages.js'

export type MailKind = 'personal' | 'transactional' | 'marketing'

export const MAIL_KIND_ORDER: readonly MailKind[] = ['personal', 'transactional', 'marketing']

/**
 * Getters, so every read is in the reader's language (Paraglide) while callers keep reading plain strings.
 */
export const MAIL_KINDS: Record<MailKind, { label: string; line: string; rules: readonly string[] }> = {
  personal: {
    get label() {
      return m.email_kind_personal_label()
    },
    get line() {
      return m.email_kind_personal_line()
    },
    get rules() {
      return [m.email_kind_personal_rule_1(), m.email_kind_personal_rule_2()]
    },
  },
  transactional: {
    get label() {
      return m.email_kind_transactional_label()
    },
    get line() {
      return m.email_kind_transactional_line()
    },
    get rules() {
      return [
        m.email_kind_transactional_rule_1(),
        m.email_kind_transactional_rule_2(),
        m.email_kind_transactional_rule_3(),
      ]
    },
  },
  marketing: {
    get label() {
      return m.email_kind_marketing_label()
    },
    get line() {
      return m.email_kind_marketing_line()
    },
    get rules() {
      return [
        m.email_kind_marketing_rule_1(),
        m.email_kind_marketing_rule_2({ variable: '{{ unsubscribe_url }}' }),
        m.email_kind_marketing_rule_3(),
      ]
    },
  },
}

/** The kind of mail an Email tab shows; Contacts and Setup show none. */
export function mailKindOfTab(tab: string | null): MailKind | null {
  if (tab === 'inbox') return 'personal'
  if (tab === 'transactional') return 'transactional'
  if (tab === 'marketing') return 'marketing'
  return null
}
