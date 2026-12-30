/**
 * The studio's designed sections and the layouts made of them. Every colour, font and corner is a
 * `data-owl-token` reference to the email brand, so one set wears any company's style; the literals
 * are neutral defaults, replaced when a section is taken from the library (library.ts) and at every
 * compile. Email-safe only: tables, inline CSS, no background pictures; `owl-stack` columns stack and
 * `owl-pad` / `owl-h1` / `owl-h2` tighten on phones (OWL_BASE_LAYOUT's base CSS). Names and example texts are in
 * the reader's language, so a German company starts with a German footer. Client-safe.
 */
import { m } from '$lib/paraglide/messages.js'
import type { StarterComponent } from './starters'

/** Where a section belongs in an email; the library shows them in this order. */
export const SECTION_GROUPS = ['start', 'say', 'show', 'ask', 'end'] as const
export type SectionGroup = (typeof SECTION_GROUPS)[number]
export type DesignedSection = StarterComponent & { group: SectionGroup }

/** The pictures a new section shows until the company's own go in; the check before a send names them. */
export const PLACEHOLDER_PICTURES = 'https://placehold.co/'
/** Where a button or link of a new section leads until it has an address of its own. */
export const PLACEHOLDER_LINK = 'https://example.com'
export const LOGO_PLACEHOLDER = `${PLACEHOLDER_PICTURES}280x56/EDEDED/111111?text=Logo`

const slot = (name: string, type: 'text' | 'url' | 'image', label: string) =>
  `data-owl-slot="${name}" data-owl-slot-type="${type}" data-owl-slot-label="${label}"`

/**
 * A text that says what belongs there (“One clear sentence”) rather than something fit to send: it carries itself as a
 * mark, and the check before a send (campaigns/send-check.ts) names every one that still reads the same.
 */
export const EXAMPLE = 'data-owl-example'
const example = (text: string, is: boolean) => (is ? ` ${EXAMPLE}="${text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : '')

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
const INK = 'color:#111111;'
const inkToken = 'data-owl-token="color:foreground"'

/** The space left and right of every section's content (its padding below), in px. */
export const SECTION_INSET = 40

/** A section: one root table, one cell with the padding. */
function section(key: string, padding: string, inner: string): string {
  return `<table ${TABLE} data-owl-component="${key}" data-owl-role="section" width="100%" style="text-align:left;${INK}" ${inkToken}><tbody><tr><td class="owl-pad" style="padding:${padding};${INK}" ${inkToken}>${inner}</td></tr></tbody></table>`
}

/** What a box may stand on: the paper, the quiet fill, the main colour, the accent (ground.ts recolours it). */
export const GROUNDS = ['surface', 'muted', 'primary', 'accent'] as const
export type Ground = (typeof GROUNDS)[number]
const GROUND: Record<Ground, { bg: string; ink: string; soft: string; inkToken: string; softToken: string }> = {
  surface: { bg: '#FFFFFF', ink: '#111111', soft: '#5C5C5C', inkToken: 'foreground', softToken: 'mutedForeground' },
  muted: { bg: '#F0F0F0', ink: '#111111', soft: '#5C5C5C', inkToken: 'foreground', softToken: 'mutedForeground' },
  primary: { bg: '#111111', ink: '#FFFFFF', soft: '#FFFFFF', inkToken: 'primaryForeground', softToken: 'primaryForeground' },
  accent: { bg: '#FFC800', ink: '#111111', soft: '#111111', inkToken: 'accentForeground', softToken: 'accentForeground' },
}

const heading = (tag: 'h1' | 'h2' | 'h3', size: number, text: string, name: string, label: string, ground: Ground = 'surface', margin = '0', isExample = true) => {
  const g = GROUND[ground]
  const cls = size >= 36 ? ' class="owl-h1"' : size >= 26 ? ' class="owl-h2"' : ''
  const tracking = size >= 26 ? '-0.02em' : '-0.01em'
  return `<${tag}${cls} data-owl-token="color:${g.inkToken};font-family:headingFont" style="margin:${margin};font-family:Georgia,serif;font-size:${size}px;line-height:${size >= 36 ? 1.08 : 1.2};letter-spacing:${tracking};font-weight:normal;text-wrap:balance;color:${g.ink};" ${slot(name, 'text', label)}${example(text, isExample)}>${text}</${tag}>`
}
const para = (text: string, name: string, label: string, o: { size?: number; soft?: boolean; ground?: Ground; margin?: string; example?: string | false } = {}) => {
  const g = GROUND[o.ground ?? 'surface']
  return `<p data-owl-token="color:${o.soft ? g.softToken : g.inkToken}" style="margin:${o.margin ?? '0'};font-size:${o.size ?? 16}px;line-height:1.6;text-wrap:pretty;color:${o.soft ? g.soft : g.ink};" ${slot(name, 'text', label)}${example(typeof o.example === 'string' ? o.example : text, o.example !== false)}>${text}</p>`
}
/** Padding sits on the link; Outlook, which ignores it there, takes it from the cell. */
const button = (text: string, ground: Ground = 'primary', name = 'button') => {
  const g = GROUND[ground]
  return `<table ${TABLE} style="border-collapse:separate;"><tbody><tr><td data-owl-token="background-color:${ground};border-radius:radius" bgcolor="${g.bg}" style="background-color:${g.bg};border-radius:8px;mso-padding-alt:15px 26px;"><a href="${PLACEHOLDER_LINK}" target="_blank" data-owl-token="background-color:${ground};color:${g.inkToken};border-radius:radius" style="display:inline-block;background-color:${g.bg};color:${g.ink};font-size:16px;font-weight:600;line-height:1.25;text-decoration:none;padding:15px 26px;border-radius:8px;" ${slot(`${name}_link`, 'url', m.email_seclabel_button_link())}><span data-owl-token="background-color:${ground};color:${g.inkToken}" style="background-color:${g.bg};color:${g.ink};" ${slot(name, 'text', m.email_seclabel_button())}>${text}</span></a></td></tr></tbody></table>`
}
const textLink = (text: string, name: string) =>
  `<a href="${PLACEHOLDER_LINK}" target="_blank" ${inkToken} style="font-size:16px;line-height:1.6;font-weight:600;${INK}text-decoration:underline;text-underline-offset:3px;" ${slot(`${name}_url`, 'url', m.email_seclabel_link())}><span ${inkToken} style="${INK}" ${slot(name, 'text', m.email_seclabel_link_text())}>${text}</span></a>`
const picture = (name: string, label: string, alt: string, ratio: string, width = '100%') =>
  `<img src="${PLACEHOLDER_PICTURES}${ratio}/EDEDED/EDEDED" alt="${alt}" data-owl-token="border-radius:radius" style="display:block;width:${width};max-width:100%;height:auto;border-radius:8px;" ${slot(name, 'image', label)}>`
/** A box with its own ground, corners from the brand. */
const box = (ground: Ground, padding: string, inner: string) => {
  const g = GROUND[ground]
  return `<table ${TABLE} width="100%" style="width:100%;border-collapse:separate;"><tbody><tr><td class="owl-box" data-owl-token="background-color:${ground};color:${g.inkToken};border-radius:radius" bgcolor="${g.bg}" style="background-color:${g.bg};background-image:linear-gradient(${g.bg},${g.bg});color:${g.ink};border-radius:8px;padding:${padding};">${inner}</td></tr></tbody></table>`
}
const gap = (px: number) => `<div style="height:${px}px;line-height:${px}px;font-size:1px;">&nbsp;</div>`
const line = '<div data-owl-token="border-top-color:border" style="border-top:1px solid #E2E2E2;font-size:1px;line-height:1px;">&nbsp;</div>'
const row = (cells: string) => `<table ${TABLE} width="100%" style="width:100%;"><tbody><tr>${cells}</tr></tbody></table>`
const cell = (width: string, padding: string, inner: string, o: { stack?: boolean; valign?: string } = {}) =>
  `<td${o.stack === false ? '' : ' class="owl-stack"'} width="${width}" style="width:${width};padding:${padding};vertical-align:${o.valign ?? 'top'};">${inner}</td>`

const def = (group: SectionGroup, key: string, name: string, description: string, padding: string, inner: string): DesignedSection => ({
  key, name, description, group, role: 'section', html: section(key, padding, inner),
})

const step = (n: number, title: string, text: string) =>
  row(
    `<td width="52" style="width:52px;vertical-align:top;padding:0;"><table ${TABLE} style="border-collapse:separate;"><tbody><tr><td width="36" height="36" align="center" valign="middle" data-owl-token="background-color:muted;color:foreground" bgcolor="#F0F0F0" style="width:36px;height:36px;border-radius:18px;background-color:#F0F0F0;${INK}font-size:15px;font-weight:600;line-height:36px;text-align:center;">${n}</td></tr></tbody></table></td>` +
      `<td style="vertical-align:top;padding:5px 0 0 0;">${heading('h3', 18, title, `step_${n}_title`, m.email_seclabel_step({ n: n }), 'surface', '0 0 4px 0', false)}${para(text, `step_${n}_text`, m.email_seclabel_step_text({ n: n }), { soft: true })}</td>`,
  )
const number = (n: number, value: string, text: string) =>
  cell('33%', n === 3 ? '0' : '0 16px 0 0', `${heading('h2', 40, value, `number_${n}`, m.email_seclabel_number({ n: n }), 'surface', '0', false)}${para(text, `number_${n}_text`, m.email_seclabel_number_text({ n: n }), { size: 15, soft: true, margin: '6px 0 0 0' })}`)
const article = (n: number, title: string, text: string) =>
  row(
    cell('38%', '0 24px 0 0', picture(`article_${n}_picture`, m.email_seclabel_picture_n({ n: n }), '', '420x315')) +
      cell('62%', '0', `${heading('h3', 20, title, `article_${n}_title`, m.email_seclabel_title_n({ n: n }), 'surface', '0 0 6px 0')}${para(text, `article_${n}_text`, m.email_seclabel_text_n({ n: n }), { soft: true, margin: '0 0 8px 0' })}${textLink(m.email_sectext_read_more(), `article_${n}_link`)}`, { valign: 'middle' }),
  )

/**
 * Every designed section, its name and example texts in the language of whoever asks. `wordmark` (HTML-escaped): the
 * company's name where its logo would be, for a company without one.
 */
export const designedSections = (wordmark: string | null = null): DesignedSection[] => [
  def('start', 'masthead', m.email_secname_masthead(), m.email_secuse_masthead(), '16px 40px 12px 40px',
    row(
      `<td style="vertical-align:middle;padding:0;">${wordmark ? heading('h2', 22, wordmark, 'wordmark', m.email_seclabel_logo(), 'surface', '0', false) : `<img src="${LOGO_PLACEHOLDER}" alt="Logo" width="140" style="display:block;width:140px;height:auto;" ${slot('logo', 'image', m.email_seclabel_logo())}>`}</td>` +
        `<td align="right" style="vertical-align:middle;padding:0;text-align:right;">${para(m.email_sectext_masthead_dateline(), 'dateline', m.email_seclabel_dateline(), { size: 14, soft: true, example: false })}</td>`,
    )),
  def('start', 'opener', m.email_secname_opener(), m.email_secuse_opener(), '36px 40px 28px 40px',
    `${heading('h1', 44, m.email_sectext_opener_headline(), 'headline', m.email_seclabel_headline())}${para(m.email_sectext_opener_lead(), 'lead', m.email_seclabel_text(), { size: 18, soft: true, margin: '18px 0 26px 0' })}${button(m.email_sectext_have_a_look())}`),
  def('start', 'opener-picture', m.email_secname_opener_picture(), m.email_secuse_opener_picture(), '20px 40px 20px 40px',
    `${picture('picture', m.email_seclabel_picture(), '', '1080x640')}${heading('h1', 40, m.email_sectext_opener_picture_headline(), 'headline', m.email_seclabel_headline(), 'surface', '30px 0 0 0')}${para(m.email_sectext_opener_picture_lead(), 'lead', m.email_seclabel_text(), { size: 18, soft: true, margin: '14px 0 0 0' })}`),
  def('start', 'opener-colour', m.email_secname_opener_colour(), m.email_secuse_opener_colour(), '20px 40px 20px 40px',
    box('primary', '52px 40px 48px 40px', `${heading('h1', 42, m.email_sectext_opener_colour_headline(), 'headline', m.email_seclabel_headline(), 'primary')}${para(m.email_sectext_opener_colour_lead(), 'lead', m.email_seclabel_text(), { size: 18, ground: 'primary', margin: '16px 0 0 0' })}`)),
  def('say', 'body-text', m.email_secname_body_text(), m.email_secuse_body_text(), '12px 40px',
    para(m.email_sectext_body_text(), 'text', m.email_seclabel_text(), { size: 17 })),
  def('say', 'subhead', m.email_secname_subhead(), m.email_secuse_subhead(), '20px 40px 12px 40px',
    `${heading('h2', 28, m.email_sectext_subhead_heading(), 'heading', m.email_seclabel_heading(), 'surface', '0 0 10px 0')}${para(m.email_sectext_subhead_text(), 'text', m.email_seclabel_text())}`),
  def('say', 'steps', m.email_secname_steps(), m.email_secuse_steps(), '20px 40px',
    [step(1, m.email_sectext_step_1_title(), m.email_sectext_step_1_text()), step(2, m.email_sectext_step_2_title(), m.email_sectext_step_2_text()), step(3, m.email_sectext_step_3_title(), m.email_sectext_step_3_text())].join(gap(22))),
  def('say', 'note', m.email_secname_note(), m.email_secuse_note(), '12px 40px',
    box('muted', '22px 26px', `${heading('h3', 18, m.email_sectext_note_title(), 'title', m.email_seclabel_title(), 'muted', '0 0 4px 0', false)}${para(m.email_sectext_note_text(), 'text', m.email_seclabel_text(), { ground: 'muted' })}`)),
  def('say', 'quote', m.email_secname_quote(), m.email_secuse_quote(), '28px 40px',
    `${heading('h2', 28, m.email_sectext_quote_quote(), 'quote', m.email_seclabel_quote())}${para(m.email_sectext_quote_person(), 'person', m.email_seclabel_person(), { size: 15, soft: true, margin: '16px 0 0 0' })}`),
  def('show', 'picture-text', m.email_secname_picture_text(), m.email_secuse_picture_text(), '20px 40px',
    row(
      cell('50%', '0 28px 0 0', picture('picture', m.email_seclabel_picture(), '', '520x520')) +
        cell('50%', '0', `${heading('h2', 26, m.email_sectext_picture_text_heading(), 'heading', m.email_seclabel_heading(), 'surface', '0 0 10px 0')}${para(m.email_sectext_picture_text_text(), 'text', m.email_seclabel_text(), { soft: true, margin: '0 0 12px 0' })}${textLink(m.email_sectext_find_out_more(), 'link')}`, { valign: 'middle' }),
    )),
  def('show', 'wide-picture', m.email_secname_wide_picture(), m.email_secuse_wide_picture(), '16px 40px',
    `${picture('picture', m.email_seclabel_picture(), '', '1080x600')}${para(m.email_sectext_wide_picture_caption(), 'caption', m.email_seclabel_caption(), { size: 14, soft: true, margin: '10px 0 0 0' })}`),
  def('show', 'articles', m.email_secname_articles(), m.email_secuse_articles(), '20px 40px',
    [article(1, m.email_sectext_article_1_title(), m.email_sectext_article_text()), article(2, m.email_sectext_article_2_title(), m.email_sectext_article_text()), article(3, m.email_sectext_article_3_title(), m.email_sectext_article_text())].join(gap(28))),
  def('show', 'numbers', m.email_secname_numbers(), m.email_secuse_numbers(), '24px 40px',
    row(number(1, '12', m.email_sectext_number_text()) + number(2, '48', m.email_sectext_number_text()) + number(3, '3×', m.email_sectext_number_text()))),
  def('ask', 'event', m.email_secname_event(), m.email_secuse_event(), '16px 40px',
    box('muted', '28px 28px', row(
      `<td width="96" style="width:96px;vertical-align:top;padding:0 24px 0 0;">${heading('h2', 52, '14', 'day', m.email_seclabel_day(), 'muted', '0', false)}${para(m.email_sectext_event_month(), 'month', m.email_seclabel_month(), { size: 15, ground: 'muted', soft: true, margin: '2px 0 0 0', example: false })}</td>` +
        `<td style="vertical-align:top;padding:4px 0 0 0;">${heading('h3', 20, m.email_sectext_event_title(), 'title', m.email_seclabel_title(), 'muted', '0 0 4px 0')}${para(m.email_sectext_event_details(), 'details', m.email_seclabel_details(), { ground: 'muted', soft: true, margin: '0 0 18px 0' })}${button(m.email_sectext_event_yes())}</td>`,
    ))),
  def('ask', 'offer', m.email_secname_offer(), m.email_secuse_offer(), '16px 40px',
    box('primary', '34px 34px', `${heading('h2', 30, m.email_sectext_offer_title(), 'title', m.email_seclabel_title(), 'primary', '0 0 8px 0')}${para(m.email_sectext_offer_text(), 'text', m.email_seclabel_text(), { ground: 'primary', margin: '0 0 22px 0' })}${button(m.email_sectext_offer_button(), 'surface')}`)),
  def('ask', 'button', m.email_secname_button(), m.email_secuse_button(), '16px 40px 24px 40px',
    button(m.email_sectext_have_a_look())),
  def('end', 'sign-off', m.email_secname_sign_off(), m.email_secuse_sign_off(), '12px 40px 28px 40px',
    `${para(m.email_sectext_sign_off_bye(), 'bye', m.email_seclabel_bye(), { size: 17, example: false })}${heading('h3', 24, m.email_sectext_sign_off_name(), 'name', m.email_seclabel_name(), 'surface', '10px 0 2px 0')}${para(m.email_sectext_sign_off_role(), 'role', m.email_seclabel_role(), { size: 15, soft: true })}`),
  def('end', 'footer', m.email_secname_footer(), m.email_secuse_footer(), '20px 40px 20px 40px',
    `${line}${para(m.email_sectext_footer_why(), 'why', m.email_seclabel_why(), { size: 14, soft: true, margin: '20px 0 0 0', example: false })}${para(`{{ brand.companyName | "Company" }}, ${m.email_sectext_footer_address()}`, 'address', m.email_seclabel_address(), { size: 14, soft: true, example: m.email_sectext_footer_address() })}<p data-owl-token="color:mutedForeground" style="margin:0;font-size:14px;line-height:1.6;color:#5C5C5C;"><a href="{{ unsubscribe_url }}" data-owl-token="color:mutedForeground" style="color:#5C5C5C;text-decoration:underline;"><span data-owl-token="color:mutedForeground" style="color:#5C5C5C;" ${slot('unsubscribe', 'text', m.email_seclabel_unsubscribe())}>${m.email_seclabel_unsubscribe()}</span></a></p>`),
]

export const EMAIL_LAYOUT_KEYS = ['news', 'newsletter', 'invitation', 'welcome', 'letter', 'empty'] as const
export type EmailLayoutKey = (typeof EMAIL_LAYOUT_KEYS)[number]
export type EmailLayout = { key: EmailLayoutKey; name: string; use: string; sections: string[] }

/** Whole emails to start from. */
export const emailLayouts = (): EmailLayout[] => [
  { key: 'news', name: m.email_layout_news(), use: m.email_layout_news_use(), sections: ['masthead', 'opener-picture', 'steps', 'note', 'button', 'footer'] },
  { key: 'newsletter', name: m.email_layout_newsletter(), use: m.email_layout_newsletter_use(), sections: ['masthead', 'opener', 'articles', 'offer', 'footer'] },
  { key: 'invitation', name: m.email_layout_invitation(), use: m.email_layout_invitation_use(), sections: ['masthead', 'opener-colour', 'body-text', 'event', 'sign-off', 'footer'] },
  { key: 'welcome', name: m.email_layout_welcome(), use: m.email_layout_welcome_use(), sections: ['masthead', 'opener', 'picture-text', 'steps', 'sign-off', 'footer'] },
  { key: 'letter', name: m.email_layout_letter(), use: m.email_layout_letter_use(), sections: ['masthead', 'body-text', 'quote', 'body-text', 'sign-off', 'footer'] },
  { key: 'empty', name: m.email_layout_empty(), use: m.email_layout_empty_use(), sections: ['masthead', 'footer'] },
]
