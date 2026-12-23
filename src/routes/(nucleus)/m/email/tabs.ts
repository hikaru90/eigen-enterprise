import { m } from '$lib/paraglide/messages.js'
import type { AreaTab } from '$lib/shell/area-nav'

// Labels are read in the current locale each time (Paraglide getters), not frozen at import.

/**
 * The setup sections: SES account (with its domains), senders, templates, layouts, logs (with the queue that sends),
 * suppression, the API, webhooks. Mailboxes and Reputation are Email settings (EMAIL_SETTINGS_TABS, owner 2026-12-23). Domains were their own tab until 2026-11-14 (owner: "shouldn't that be inside of account?"):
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
  { id: 'api', get label() { return m.email_api_doc_title() }, href: '/m/email/api' },
  // Outbound webhooks (Owlery's Webhooks, 2026-12-10): beside the API — both are how the company's own systems
  // talk to its mail (the API sends and reads numbers; webhooks hear what happened).
  { id: 'webhooks', get label() { return m.email_webhooks_title() }, href: '/m/email/webhooks', match: ['/m/email/webhooks'] },
]

/**
 * Email settings, behind the settings button at the top right of both the mailbox and the Studio (owner 2026-12-23):
 * what applies to both. Mailboxes (receiving addresses, who reads them, their AI and spam switches) and the sender
 * reputation against Amazon SES's criteria (plan/mail-reputation.md). No URL moved.
 */
export const EMAIL_SETTINGS_TABS: readonly AreaTab[] = [
  { id: 'mailboxes', get label() { return m.email_mailboxes_title() }, href: '/m/email/mailboxes' },
  { id: 'reputation', get label() { return m.email_reputation_title() }, href: '/m/email/reputation' },
]

/**
 * Marketing mail's sections (2026-11-16, Contribute d7080d17): the emails built in the visual builder (Owlery's
 * builder, 2026-12-10, first: what marketing mail is made of), the campaigns that send one of them to lists
 * (Owlery's campaigns, 2026-12-10, right after the emails they send), the lists people opted into (was the Lists
 * tab at /m/email/contacts), the flows that mail them (was Setup › Flows at /m/email/flows) and what was sent.
 */
export const EMAIL_MARKETING_TABS: readonly AreaTab[] = [
  { id: 'emails', get label() { return m.email_owl_emails_title() }, href: '/m/email/marketing/emails', match: ['/m/email/marketing/emails'] },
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
 * The Email area's sections. Three kinds of mail differ in law and in practice (Contribute d7080d17, owner
 * 2026-11-16: "those are the 3 pillars of mailings"): personal mail (the inbox), marketing mail (lists, campaigns,
 * flows) and transactional mail (sent because of something the recipient did; owner and admins only). Then Contacts
 * (the people you know; tab id `people`), how sending is set up, and the Email settings. Kept beside the routes: the
 * shell's area-nav lists only the shell-owned areas.
 */
export const EMAIL_TABS: readonly AreaTab[] = [
  { id: 'inbox', get label() { return m.email_kind_personal_label() }, href: '/m/email/inbox', match: ['/m/email/inbox'] },
  {
    id: 'marketing',
    get label() { return m.email_studio_tab_marketing() },
    href: '/m/email/marketing/emails',
    match: ['/m/email/marketing'],
  },
  { id: 'transactional', get label() { return m.email_studio_tab_transactional() }, href: '/m/email/transactional' },
  { id: 'people', get label() { return m.email_contacts() }, href: '/m/email/people' },
  {
    id: 'setup',
    get label() { return m.email_tab_setup() },
    href: '/m/email/setup',
    match: EMAIL_SETUP_TABS.flatMap((t) => [t.href, ...(t.match ?? [])]),
  },
  ...EMAIL_SETTINGS_TABS,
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
 * The places of the Email area (owner 2026-12-23: mailbox and Studio are different things, so no toggle between them):
 * - mailbox: a person's own mail. No tabs; its folder rail is the menu.
 * - studio: everything the company sends (marketing, transactional), Contacts, and how sending is set up. A button at
 *   the top right goes there and back.
 * - settings: Email settings, behind the settings button in both.
 * No URL moved; the place is read from the tab the path belongs to.
 */
export type EmailMode = 'mailbox' | 'studio' | 'settings'

const MODE_OF_TAB: Record<string, EmailMode> = {
  inbox: 'mailbox',
  marketing: 'studio',
  transactional: 'studio',
  people: 'studio',
  setup: 'studio',
  mailboxes: 'settings',
  reputation: 'settings',
}

/** The mode a tab of the Email area belongs to (null for no tab). */
export function emailModeOfTab(tabId: string | null): EmailMode | null {
  return tabId ? (MODE_OF_TAB[tabId] ?? null) : null
}

/** The tabs of one mode, as this person sees them. */
export function emailModeTabs(viewer: { isAdmin: boolean }, mode: EmailMode): readonly AreaTab[] {
  return emailTabs(viewer).filter((t) => MODE_OF_TAB[t.id] === mode)
}

/**
 * The Email Studio's sidebar (owner 2026-12-23: the second sidebar Settings has, instead of tabs): marketing mail,
 * then transactional mail and Contacts without a heading of their own, then how sending is set up.
 */
export function emailStudioGroups(viewer: { isAdmin: boolean }): { id: string; label: string | null; tabs: readonly AreaTab[] }[] {
  return [
    { id: 'marketing', label: m.email_studio_tab_marketing(), tabs: emailMarketingTabs(viewer) },
    { id: 'mail', label: null, tabs: emailTabs(viewer).filter((t) => t.id === 'transactional' || t.id === 'people') },
    { id: 'setup', label: m.email_tab_setup(), tabs: EMAIL_SETUP_TABS },
  ]
}

/** The cookie remembering whether a person last went to the mailbox or the Studio — a UI convenience only: /m/email opens it. */
export const EMAIL_MODE_COOKIE = 'ee_email_mode'

/** Where /m/email opens: Studio only when the person last chose it and may see Studio pages; else the Mailbox. */
export function emailLanding(viewer: { isAdmin: boolean }, remembered: string | undefined): string {
  const studio = emailModeTabs(viewer, 'studio')
  return remembered === 'studio' && studio.length > 0 ? studio[0].href : '/m/email/inbox'
}
