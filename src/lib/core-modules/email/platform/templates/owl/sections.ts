/**
 * The studio's designed sections and the layouts made of them. Every colour, font and corner is a
 * `data-owl-token` reference to the email brand, so one set wears any company's style; the literals
 * are neutral defaults, replaced when a section is taken from the library (library.ts) and at every
 * compile. Email-safe only: tables, inline CSS, no background pictures; `owl-stack` columns stack and
 * `owl-pad` / `owl-h1` / `owl-h2` tighten on phones (OWL_BASE_LAYOUT's base CSS). Client-safe: plain strings.
 */
import type { StarterComponent } from './starters'

/** Where a section belongs in an email; the library shows them in this order. */
export type SectionGroup = 'start' | 'say' | 'show' | 'ask' | 'end'
export type DesignedSection = StarterComponent & { group: SectionGroup }

const slot = (name: string, type: 'text' | 'url' | 'image', label: string) =>
  `data-owl-slot="${name}" data-owl-slot-type="${type}" data-owl-slot-label="${label}"`

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
const INK = 'color:#111111;'
const inkToken = 'data-owl-token="color:foreground"'

/** A section: one root table, one cell with the padding. */
function section(key: string, padding: string, inner: string): string {
  return `<table ${TABLE} data-owl-component="${key}" data-owl-role="section" width="100%" style="text-align:left;${INK}" ${inkToken}><tbody><tr><td class="owl-pad" style="padding:${padding};${INK}" ${inkToken}>${inner}</td></tr></tbody></table>`
}

type Ground = 'surface' | 'muted' | 'primary' | 'accent'
const GROUND: Record<Ground, { bg: string; ink: string; soft: string; inkToken: string; softToken: string }> = {
  surface: { bg: '#FFFFFF', ink: '#111111', soft: '#5C5C5C', inkToken: 'foreground', softToken: 'mutedForeground' },
  muted: { bg: '#F0F0F0', ink: '#111111', soft: '#5C5C5C', inkToken: 'foreground', softToken: 'mutedForeground' },
  primary: { bg: '#111111', ink: '#FFFFFF', soft: '#FFFFFF', inkToken: 'primaryForeground', softToken: 'primaryForeground' },
  accent: { bg: '#FFC800', ink: '#111111', soft: '#111111', inkToken: 'accentForeground', softToken: 'accentForeground' },
}

const heading = (tag: 'h1' | 'h2' | 'h3', size: number, text: string, name: string, label: string, ground: Ground = 'surface', margin = '0') => {
  const g = GROUND[ground]
  const cls = size >= 36 ? ' class="owl-h1"' : size >= 26 ? ' class="owl-h2"' : ''
  const tracking = size >= 26 ? '-0.02em' : '-0.01em'
  return `<${tag}${cls} data-owl-token="color:${g.inkToken};font-family:headingFont" style="margin:${margin};font-family:Georgia,serif;font-size:${size}px;line-height:${size >= 36 ? 1.08 : 1.2};letter-spacing:${tracking};font-weight:normal;text-wrap:balance;color:${g.ink};" ${slot(name, 'text', label)}>${text}</${tag}>`
}
const para = (text: string, name: string, label: string, o: { size?: number; soft?: boolean; ground?: Ground; margin?: string } = {}) => {
  const g = GROUND[o.ground ?? 'surface']
  return `<p data-owl-token="color:${o.soft ? g.softToken : g.inkToken}" style="margin:${o.margin ?? '0'};font-size:${o.size ?? 16}px;line-height:1.6;text-wrap:pretty;color:${o.soft ? g.soft : g.ink};" ${slot(name, 'text', label)}>${text}</p>`
}
/** Padding sits on the link; Outlook, which ignores it there, takes it from the cell. */
const button = (text: string, ground: Ground = 'primary', name = 'button') => {
  const g = GROUND[ground]
  return `<table ${TABLE} style="border-collapse:separate;"><tbody><tr><td data-owl-token="background-color:${ground};border-radius:radius" bgcolor="${g.bg}" style="background-color:${g.bg};border-radius:8px;mso-padding-alt:15px 26px;"><a href="https://example.com" target="_blank" data-owl-token="background-color:${ground};color:${g.inkToken};border-radius:radius" style="display:inline-block;background-color:${g.bg};color:${g.ink};font-size:16px;font-weight:600;line-height:1.25;text-decoration:none;padding:15px 26px;border-radius:8px;" ${slot(`${name}_link`, 'url', 'Button link')}><span data-owl-token="background-color:${ground};color:${g.inkToken}" style="background-color:${g.bg};color:${g.ink};" ${slot(name, 'text', 'Button')}>${text}</span></a></td></tr></tbody></table>`
}
const textLink = (text: string, name: string) =>
  `<a href="https://example.com" target="_blank" ${inkToken} style="font-size:16px;line-height:1.6;font-weight:600;${INK}text-decoration:underline;text-underline-offset:3px;" ${slot(`${name}_url`, 'url', 'Link')}><span ${inkToken} style="${INK}" ${slot(name, 'text', 'Link text')}>${text}</span></a>`
const picture = (name: string, label: string, alt: string, ratio: string, width = '100%') =>
  `<img src="https://placehold.co/${ratio}/EDEDED/9A9A9A?text=Picture" alt="${alt}" data-owl-token="border-radius:radius" style="display:block;width:${width};max-width:100%;height:auto;border-radius:8px;" ${slot(name, 'image', label)}>`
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

/** The offer on one of the brand's grounds, its button always the one that stands out there. */
export const offerBox = (ground: Ground) =>
  box(ground, '34px 34px', `${heading('h2', 30, 'What is on offer', 'title', 'Title', ground, '0 0 8px 0')}${para('What is included, in one or two sentences.', 'text', 'Text', { ground, margin: '0 0 22px 0' })}${button('Get it', ground === 'primary' ? 'surface' : 'primary')}`)

const def = (group: SectionGroup, key: string, name: string, description: string, padding: string, inner: string): DesignedSection => ({
  key, name, description, group, role: 'section', html: section(key, padding, inner),
})

const step = (n: number, title: string, text: string) =>
  row(
    `<td width="52" style="width:52px;vertical-align:top;padding:0;"><table ${TABLE} style="border-collapse:separate;"><tbody><tr><td width="36" height="36" align="center" valign="middle" data-owl-token="background-color:muted;color:foreground" bgcolor="#F0F0F0" style="width:36px;height:36px;border-radius:18px;background-color:#F0F0F0;${INK}font-size:15px;font-weight:600;line-height:36px;text-align:center;">${n}</td></tr></tbody></table></td>` +
      `<td style="vertical-align:top;padding:5px 0 0 0;">${heading('h3', 18, title, `step_${n}_title`, `Step ${n}`, 'surface', '0 0 4px 0')}${para(text, `step_${n}_text`, `Step ${n} text`, { soft: true })}</td>`,
  )
const number = (n: number, value: string, text: string) =>
  cell('33%', n === 3 ? '0' : '0 16px 0 0', `${heading('h2', 40, value, `number_${n}`, `Number ${n}`)}${para(text, `number_${n}_text`, `Number ${n} text`, { size: 15, soft: true, margin: '6px 0 0 0' })}`)
const article = (n: number, title: string, text: string) =>
  row(
    cell('38%', '0 24px 0 0', picture(`article_${n}_picture`, `Picture ${n}`, title, '420x315')) +
      cell('62%', '0', `${heading('h3', 20, title, `article_${n}_title`, `Title ${n}`, 'surface', '0 0 6px 0')}${para(text, `article_${n}_text`, `Text ${n}`, { soft: true, margin: '0 0 8px 0' })}${textLink('Read more', `article_${n}_link`)}`, { valign: 'middle' }),
  )

export const DESIGNED_SECTIONS: DesignedSection[] = [
  def('start', 'masthead', 'Logo and date', 'The logo on the left, a short line on the right.', '16px 40px 12px 40px',
    row(
      `<td style="vertical-align:middle;padding:0;"><img src="https://placehold.co/280x56/FFFFFF/111111?text=Logo" alt="Logo" width="140" style="display:block;width:140px;height:auto;" ${slot('logo', 'image', 'Logo')}></td>` +
        `<td align="right" style="vertical-align:middle;padding:0;text-align:right;">${para('December', 'dateline', 'Line on the right', { size: 14, soft: true })}</td>`,
    )),
  def('start', 'opener', 'Headline', 'A big headline, a sentence and a button.', '36px 40px 28px 40px',
    `${heading('h1', 44, 'One clear sentence', 'headline', 'Headline')}${para('What it is and why it matters to the person reading. Two sentences are enough.', 'lead', 'Text', { size: 18, soft: true, margin: '18px 0 26px 0' })}${button('Have a look')}`),
  def('start', 'opener-picture', 'Picture and headline', 'A wide picture, then the headline.', '20px 40px 20px 40px',
    `${picture('picture', 'Picture', 'Picture', '1080x640')}${heading('h1', 40, 'Show it, then say it', 'headline', 'Headline', 'surface', '30px 0 0 0')}${para('One or two sentences that say what the picture shows.', 'lead', 'Text', { size: 18, soft: true, margin: '14px 0 0 0' })}`),
  def('start', 'opener-colour', 'Headline on colour', 'The headline on one of your colours.', '20px 40px 20px 40px',
    box('primary', '52px 40px 48px 40px', `${heading('h1', 42, 'Said out loud', 'headline', 'Headline', 'primary')}${para('For the one email that should stand out from the rest.', 'lead', 'Text', { size: 18, ground: 'primary', margin: '16px 0 0 0' })}`)),
  def('say', 'body-text', 'Text', 'A few short paragraphs.', '12px 40px',
    para('Write as you would to one person. One thought per paragraph, two or three sentences each.', 'text', 'Text', { size: 17 })),
  def('say', 'subhead', 'Heading and text', 'A smaller heading with a paragraph.', '20px 40px 12px 40px',
    `${heading('h2', 28, 'What changes', 'heading', 'Heading', 'surface', '0 0 10px 0')}${para('Say what is different from now on.', 'text', 'Text')}`),
  def('say', 'steps', 'Three steps', 'Three numbered steps, one below the other.', '20px 40px',
    [step(1, 'First', 'What happens first.'), step(2, 'Then', 'What comes next.'), step(3, 'Done', 'What they have at the end.')].join(gap(22))),
  def('say', 'note', 'Note', 'A quiet box for one thing worth knowing.', '12px 40px',
    box('muted', '22px 26px', `${heading('h3', 18, 'Good to know', 'title', 'Title', 'muted', '0 0 4px 0')}${para('The one detail people ask about.', 'text', 'Text', { ground: 'muted' })}`)),
  def('say', 'quote', 'Quote', 'What a customer said, with name.', '28px 40px',
    `${heading('h2', 28, '“A sentence a customer really said.”', 'quote', 'Quote')}${para('Name, company', 'person', 'Who said it', { size: 15, soft: true, margin: '16px 0 0 0' })}`),
  def('show', 'picture-text', 'Picture and text', 'Side by side; below each other on a phone.', '20px 40px',
    row(
      cell('50%', '0 28px 0 0', picture('picture', 'Picture', 'Picture', '520x520')) +
        cell('50%', '0', `${heading('h2', 26, 'Next to the picture', 'heading', 'Heading', 'surface', '0 0 10px 0')}${para('Two or three sentences beside it.', 'text', 'Text', { soft: true, margin: '0 0 12px 0' })}${textLink('Find out more', 'link')}`, { valign: 'middle' }),
    )),
  def('show', 'wide-picture', 'Wide picture', 'One picture with a line below.', '16px 40px',
    `${picture('picture', 'Picture', 'Picture', '1080x600')}${para('What the picture shows.', 'caption', 'Line below', { size: 14, soft: true, margin: '10px 0 0 0' })}`),
  def('show', 'articles', 'Three stories', 'Picture, title and link for each story.', '20px 40px',
    [article(1, 'The first story', 'One sentence that makes people want to read on.'), article(2, 'The second story', 'One sentence that makes people want to read on.'), article(3, 'The third story', 'One sentence that makes people want to read on.')].join(gap(28))),
  def('show', 'numbers', 'Three numbers', 'Three figures side by side.', '24px 40px',
    row(number(1, '12', 'what it counts') + number(2, '48 h', 'what it counts') + number(3, '3×', 'what it counts'))),
  def('ask', 'event', 'Date and place', 'When, where, and a button to say yes.', '16px 40px',
    box('muted', '28px 28px', row(
      `<td width="96" style="width:96px;vertical-align:top;padding:0 24px 0 0;">${heading('h2', 52, '14', 'day', 'Day', 'muted')}${para('January', 'month', 'Month', { size: 15, ground: 'muted', soft: true, margin: '2px 0 0 0' })}</td>` +
        `<td style="vertical-align:top;padding:4px 0 0 0;">${heading('h3', 20, 'What happens that day', 'title', 'Title', 'muted', '0 0 4px 0')}${para('5 pm, online. About 30 minutes.', 'details', 'Time and place', { ground: 'muted', soft: true, margin: '0 0 18px 0' })}${button('I’ll be there')}</td>`,
    ))),
  def('ask', 'offer', 'Offer', 'What they get, the price, one button.', '16px 40px',
    offerBox('primary')),
  def('ask', 'button', 'Button', 'One button. One per email works best.', '16px 40px 24px 40px', button('Have a look')),
  def('end', 'sign-off', 'Greeting', 'Goodbye with name and role.', '12px 40px 28px 40px',
    `${para('Best wishes', 'bye', 'Goodbye', { size: 17 })}${heading('h3', 24, 'Your name', 'name', 'Name', 'surface', '10px 0 2px 0')}${para('Role, company', 'role', 'Role', { size: 15, soft: true })}`),
  def('end', 'footer', 'Footer', 'Why they get this, your address, unsubscribe.', '20px 40px 20px 40px',
    `${line}${para('You get this email because you signed up for it.', 'why', 'Why they get it', { size: 14, soft: true, margin: '20px 0 0 0' })}${para('{{ brand.companyName | "Company" }}, street, city', 'address', 'Sender address', { size: 14, soft: true })}<p data-owl-token="color:mutedForeground" style="margin:0;font-size:14px;line-height:1.6;color:#5C5C5C;"><a href="{{ unsubscribe_url }}" data-owl-token="color:mutedForeground" style="color:#5C5C5C;text-decoration:underline;"><span data-owl-token="color:mutedForeground" style="color:#5C5C5C;" ${slot('unsubscribe', 'text', 'Unsubscribe')}>Unsubscribe</span></a></p>`),
]

export type EmailLayout = { key: string; name: string; use: string; sections: string[] }

/** Whole emails to start from. */
export const EMAIL_LAYOUTS: EmailLayout[] = [
  { key: 'news', name: 'Announcement', use: 'One new thing', sections: ['masthead', 'opener-picture', 'steps', 'note', 'button', 'footer'] },
  { key: 'newsletter', name: 'Newsletter', use: 'Several stories', sections: ['masthead', 'opener', 'articles', 'offer', 'footer'] },
  { key: 'invitation', name: 'Invitation', use: 'A date and a yes', sections: ['masthead', 'opener-colour', 'body-text', 'event', 'sign-off', 'footer'] },
  { key: 'welcome', name: 'Welcome', use: 'The first email', sections: ['masthead', 'opener', 'picture-text', 'steps', 'sign-off', 'footer'] },
  { key: 'letter', name: 'Letter', use: 'From one person', sections: ['masthead', 'body-text', 'quote', 'body-text', 'sign-off', 'footer'] },
]
