import type { AreaTab } from '$lib/shell/area-nav'

/**
 * The setup sections: SES account (with its domains), senders, mailboxes (receiving addresses), templates, layouts,
 * logs, suppression, reputation, the API. Mailboxes (the receiving addresses, hello@ and personal ones) moved to the
 * Mailbox mode on 2026-12-10 (wish round 12-10, "Postfach | Studio"); its URL stays /m/email/mailboxes. Domains were their own tab until 2026-11-14 (owner: "shouldn't that be inside of account?"):
 * they are listed and added under Account now; a domain's DNS page stays at /m/email/domains/<id>. Flows moved to
 * Marketing mail on 2026-11-16 (Contribute d7080d17). Templates and layouts stay here: both transactional and
 * marketing mail use them.
 */
export const EMAIL_SETUP_TABS: readonly AreaTab[] = [
  { id: 'account', label: 'Account', href: '/m/email/setup', match: ['/m/email/domains'] },
  { id: 'senders', label: 'Senders', href: '/m/email/senders' },
  { id: 'templates', label: 'Templates', href: '/m/email/templates' },
  { id: 'layouts', label: 'Layouts', href: '/m/email/layouts' },
  { id: 'logs', label: 'Logs', href: '/m/email/logs' },
  { id: 'suppression', label: 'Suppression', href: '/m/email/suppression' },
  // Sender reputation against Amazon SES's criteria, flagged slices, holds (plan/mail-reputation.md, 2026-11-27).
  { id: 'reputation', label: 'Reputation', href: '/m/email/reputation' },
  { id: 'api', label: 'API', href: '/m/email/api' },
]

/**
 * Marketing mail's sections (2026-11-16, Contribute d7080d17): the emails built in the visual builder (Owlery's
 * builder, 2026-12-10, first: what marketing mail is made of), the lists people opted into (was the Lists tab at
 * /m/email/contacts), the flows that mail them (was Setup › Flows at /m/email/flows) and what those flows sent.
 */
export const EMAIL_MARKETING_TABS: readonly AreaTab[] = [
  { id: 'emails', label: 'Emails', href: '/m/email/marketing/emails' },
  {
    id: 'lists',
    label: 'Lists',
    href: '/m/email/marketing/lists',
    match: ['/m/email/marketing/lists'],
  },
  { id: 'flows', label: 'Flows', href: '/m/email/marketing/flows' },
  { id: 'sent', label: 'Sent', href: '/m/email/marketing/sent' },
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
  { id: 'inbox', label: 'Personal mail', href: '/m/email/inbox', match: ['/m/email/inbox'] },
  { id: 'transactional', label: 'Transactional mail', href: '/m/email/transactional' },
  {
    id: 'marketing',
    label: 'Marketing mail',
    href: '/m/email/marketing/emails',
    match: ['/m/email/marketing'],
  },
  { id: 'people', label: 'Contacts', href: '/m/email/people' },
  { id: 'mailboxes', label: 'Mailboxes', href: '/m/email/mailboxes' },
  {
    id: 'setup',
    label: 'Setup',
    href: '/m/email/setup',
    match: EMAIL_SETUP_TABS.flatMap((t) => [t.href, ...(t.match ?? [])]),
  },
]

/** The tabs this person sees: Transactional mail only for the owner and admins (its page refuses everyone else). */
export function emailTabs(viewer: { isAdmin: boolean }): readonly AreaTab[] {
  return viewer.isAdmin ? EMAIL_TABS : EMAIL_TABS.filter((t) => t.id !== 'transactional')
}

/** Marketing mail's sections for this person: what the flows sent is for the owner and admins only, like transactional mail. */
export function emailMarketingTabs(viewer: { isAdmin: boolean }): readonly AreaTab[] {
  return viewer.isAdmin ? EMAIL_MARKETING_TABS : EMAIL_MARKETING_TABS.filter((t) => t.id !== 'sent')
}

/**
 * The two modes of the Email area (wish round 12-10, owner: "a toggle between personal mail and mail studio"):
 * - mailbox ("Postfach"): a person's own mail — the inbox (personal and owned shared addresses), Contacts, Mailboxes.
 * - studio: everything the company sends — transactional mail and its log, marketing mail (Owlery's builder,
 *   lists, flows, sent) and how sending is set up (account, domains, senders, templates, layouts, logs,
 *   suppression, reputation, API).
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
