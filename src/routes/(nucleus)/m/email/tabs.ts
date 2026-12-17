import { m } from '$lib/paraglide/messages.js'
import type { AreaTab } from '$lib/shell/area-nav'

// Labels are read in the current locale each time (Paraglide getters), not frozen at import.

/**
 * The setup sections: SES account (with its domains), senders, mailboxes (receiving addresses), templates, layouts,
 * logs (with the queue that sends), suppression, reputation, the API, webhooks. Mailboxes (the receiving addresses, hello@ and personal ones) moved to the
 * Mailbox mode on 2026-12-10 (wish round 12-10, "Postfach | Studio"); its URL stays /m/email/mailboxes. Domains were their own tab until 2026-11-14 (owner: "shouldn't that be inside of account?"):
 * they are listed and added under Account now; a domain's DNS page stays at /m/email/domains/<id>. Flows moved to
 * Marketing mail on 2026-11-16 (Contribute d7080d17). Templates and layouts stay here: both transactional and
 * marketing mail use them.
 */
export const EMAIL_SETUP_TABS: readonly AreaTab[] = [
  { id: 'account', get label() { return m.email_setup_account() }, href: '/m/email/setup', match: ['/m/email/domains'] },
  { id: 'senders', get label() { return m.email_senders_title() }, href: '/m/email/senders' },
  { id: 'templates', get label() { return m.email_templates_title() }, href: '/m/email/templates' },
  { id: 'layouts', get label() { return m.email_layouts_title() }, href: '/m/email/layouts' },
  { id: 'logs', get label() { return m.email_logs_title() }, href: '/m/email/logs' },
  { id: 'suppression', get label() { return m.email_suppression_title() }, href: '/m/email/suppression' },
  // Sender reputation against Amazon SES's criteria, flagged slices, holds (plan/mail-reputation.md, 2026-11-27).
  { id: 'reputation', get label() { return m.email_reputation_title() }, href: '/m/email/reputation' },
  { id: 'api', get label() { return m.email_api_doc_title() }, href: '/m/email/api' },
  // Outbound webhooks (Owlery's Webhooks, 2026-12-10): beside the API — both are how the company's own systems
  // talk to its mail (the API sends and reads numbers; webhooks hear what happened).
  { id: 'webhooks', get label() { return m.email_webhooks_title() }, href: '/m/email/webhooks', match: ['/m/email/webhooks'] },
]

/**
 * Marketing mail's sections (2026-11-16, Contribute d7080d17): the emails built in the visual builder (Owlery's
 * builder, 2026-12-10, first: what marketing mail is made of), the campaigns that send one of them to lists
 * (Owlery's campaigns, 2026-12-10, right after the emails they send), the lists people opted into (was the Lists
 * tab at /m/email/contacts), the flows that mail them (was Setup › Flows at /m/email/flows) and what was sent.
 */
export const EMAIL_MARKETING_TABS: readonly AreaTab[] = [
  { id: 'emails', get label() { return m.email_owl_emails_title() }, href: '/m/email/marketing/emails' },
  { id: 'campaigns', get label() { return m.email_campaigns_title() }, href: '/m/email/marketing/campaigns' },
  // Owlery's design system (2026-12-10): the email design on top of the Brand, the asset library, saved sections.
  { id: 'design', get label() { return m.email_design_title() }, href: '/m/email/marketing/design' },
  {
    id: 'lists',
    get label() { return m.email_lists_title() },
    href: '/m/email/marketing/lists',
    match: ['/m/email/marketing/lists'],
  },
  { id: 'flows', get label() { return m.email_flows_title() }, href: '/m/email/marketing/flows' },
  { id: 'sent', get label() { return m.email_tab_sent() }, href: '/m/email/marketing/sent' },
  // Owlery's dashboard for marketing mail (2026-12-10): sent, delivered, opened, clicked, bounced, complained per day.
  { id: 'overview', get label() { return m.email_analytics_marketing_title() }, href: '/m/email/marketing/overview' },
]

/**
 * The Email area's sections, grouped by the three kinds of mail — they differ in law and in practice
 * (Contribute d7080d17, owner 2026-11-16: "those are the 3 pillars of mailings"):
 * - Personal mail: person-to-person, the inbox (was "Inbox"; /m/email lands here, plan/email-inbox.md S6).
 * - Transactional mail: the automatic mail the company sends because of something the recipient did
 *   (was "Company mail" at /m/email/company; owner and admins only).
 * - Marketing mail: lists, the flows on them and what they sent (was the "Lists" tab and Setup › Flows).
 * Then Contacts (the people you know; tab id `people`, route /m/email/people, here since 2026-11-13) and
 * everything about how mail is set up behind one Setup tab. Kept beside the routes: the shell's area-nav
 * lists only the shell-owned areas.
 */
export const EMAIL_TABS: readonly AreaTab[] = [
  { id: 'inbox', get label() { return m.email_kind_personal_label() }, href: '/m/email/inbox', match: ['/m/email/inbox'] },
  { id: 'transactional', get label() { return m.email_kind_transactional_label() }, href: '/m/email/transactional' },
  {
    id: 'marketing',
    get label() { return m.email_kind_marketing_label() },
    href: '/m/email/marketing/emails',
    match: ['/m/email/marketing'],
  },
  { id: 'people', get label() { return m.email_contacts() }, href: '/m/email/people' },
  { id: 'mailboxes', get label() { return m.email_mailboxes_title() }, href: '/m/email/mailboxes' },
  {
    id: 'setup',
    get label() { return m.email_tab_setup() },
    href: '/m/email/setup',
    match: EMAIL_SETUP_TABS.flatMap((t) => [t.href, ...(t.match ?? [])]),
  },
]

/** The tabs this person sees: Transactional mail only for the owner and admins (its page refuses everyone else). */
export function emailTabs(viewer: { isAdmin: boolean }): readonly AreaTab[] {
  return viewer.isAdmin ? EMAIL_TABS : EMAIL_TABS.filter((t) => t.id !== 'transactional')
}

/** Marketing mail's sections for this person: what the flows and campaigns sent and its numbers are for the owner and admins only, like transactional mail. */
export function emailMarketingTabs(viewer: { isAdmin: boolean }): readonly AreaTab[] {
  return viewer.isAdmin ? EMAIL_MARKETING_TABS : EMAIL_MARKETING_TABS.filter((t) => t.id !== 'sent' && t.id !== 'overview')
}

/**
 * The two modes of the Email area (wish round 12-10, owner: "a toggle between personal mail and mail studio"):
 * - mailbox ("Postfach"): a person's own mail — the inbox (personal and owned shared addresses), Contacts, Mailboxes.
 * - studio: everything the company sends — transactional mail and its log, marketing mail (Owlery's builder,
 *   campaigns, design, lists, flows, sent, overview) and how sending is set up (account, domains, senders,
 *   templates, layouts, logs, suppression, reputation, API, webhooks).
 * No URL moved; the mode is read from the tab the path belongs to.
 */
export type EmailMode = 'mailbox' | 'studio'
export const EMAIL_MODES: readonly EmailMode[] = ['mailbox', 'studio']

const MODE_OF_TAB: Record<string, EmailMode> = {
  inbox: 'mailbox',
  people: 'mailbox',
  mailboxes: 'mailbox',
  transactional: 'studio',
  marketing: 'studio',
  setup: 'studio',
}

/** The mode a tab of the Email area belongs to (null for no tab). */
export function emailModeOfTab(tabId: string | null): EmailMode | null {
  return tabId ? (MODE_OF_TAB[tabId] ?? null) : null
}

/** The tabs of one mode, as this person sees them. */
export function emailModeTabs(viewer: { isAdmin: boolean }, mode: EmailMode): readonly AreaTab[] {
  return emailTabs(viewer).filter((t) => MODE_OF_TAB[t.id] === mode)
}

/** The cookie remembering a person's last mode — a UI convenience only: /m/email opens it. */
export const EMAIL_MODE_COOKIE = 'ee_email_mode'

/** Where /m/email opens: Studio only when the person last chose it and may see Studio pages; else the Mailbox. */
export function emailLanding(viewer: { isAdmin: boolean }, remembered: string | undefined): string {
  const studio = emailModeTabs(viewer, 'studio')
  return remembered === 'studio' && studio.length > 0 ? studio[0].href : '/m/email/inbox'
}
