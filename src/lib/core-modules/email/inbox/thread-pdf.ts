import type { MailboxView, ThreadView } from './service'
import type { AttachmentRow, MailPerson, MessageRow } from './store'
import type { Browser } from 'playwright-core'
import { m } from '$lib/paraglide/messages.js'
import { BrowserUnavailableError, requireBrowserExecutable, type BrowserProbe } from '$lib/server/browser/executable'
import { sanitizeFilename } from './compose'
import { InboxError } from './errors'
import { sanitizeMailHtml } from './html'
import { foldHtmlQuote, foldTextQuote, printedTexts, type PrintedMail } from './thread-quotes'
import { fileSize, FOLDER_NAMES, personFull } from './ui/display'

/**
 * A mail thread as a PDF (wish cd8d6a31): a record to file, e.g. with the books. Every mail of the
 * thread in the mailbox, oldest first, with who, when (to the second, with the time zone), the
 * Message-ID and the attachments' names and sizes. The server's headless browser prints it, as it does
 * sheets and documents; the page has no scripts and no network, so nothing in a mail is fetched.
 * Each HTML mail sits in its own shadow tree, so its styles stay with it.
 */

export type ThreadPdfInput = {
  thread: ThreadView
  mailbox: Pick<MailboxView, 'address' | 'displayName'>
  /** IANA name, e.g. Europe/Berlin. */
  timeZone: string
  /** BCP 47, for dates and the labels. */
  locale: 'en' | 'de'
  exportedAt: Date
}

export type ThreadPdf = { filename: string; mime: 'application/pdf'; bytes: Uint8Array<ArrayBuffer>; messages: number }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** `28 December 2026, 14:03:22 GMT+01:00`; an unknown time zone is refused. */
export function exactWhen(at: Date, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  }).format(at)
}

export function assertTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone })
  } catch {
    throw new InboxError('invalid', `“${timeZone}” is not a time zone. Use a name like Europe/Berlin.`)
  }
}

const row = (label: string, value: string, className = '') =>
  `<tr${className ? ` class="${className}"` : ''}><th scope="row">${esc(label)}</th><td>${value}</td></tr>`
const people = (list: MailPerson[]) => esc(list.map(personFull).join(', '))

function attachmentsHtml(list: AttachmentRow[], opts: { locale: 'en' | 'de' }): string {
  if (list.length === 0) return ''
  const items = list.map(
    (a) =>
      `<tr><td>${esc(a.filename ?? m.email_pdf_unnamed({}, opts))}${a.blocked ? ` <em>${esc(m.email_inbox_attachment_virus({}, opts))}</em>` : ''}</td>` +
      `<td>${esc(a.contentType)}</td><td class="size">${esc(fileSize(a.sizeBytes))}</td></tr>`,
  )
  return `<section class="files"><h3>${esc(m.email_inbox_attachments_count({ count: list.length }, opts))}</h3><table>${items.join('')}</table></section>`
}

function bodyHtml(msg: MessageRow, earlier: PrintedMail[], opts: { locale: 'en' | 'de' }): string {
  const note = (number: number) => m.email_pdf_quote_shown({ number }, opts)
  if (msg.htmlBody !== null) {
    // No cid: map: a picture that was not stored in the text is listed as an attachment.
    const { html, remoteImages } = sanitizeMailHtml(msg.htmlBody, { origin: '', images: false, inline: new Map() })
    const body = foldHtmlQuote(html, earlier, note)
    return (
      (remoteImages ? `<p class="note">${esc(m.email_pdf_remote_images({}, opts))}</p>` : '') +
      `<div class="html"><div class="host"><template shadowrootmode="open"><style>img{max-width:100%;height:auto}</style>${body}</template></div></div>`
    )
  }
  if (msg.textBody === null || msg.textBody.trim() === '') return `<p class="note">${esc(m.email_inbox_no_text({}, opts))}</p>`
  const { text, shownIn } = foldTextQuote(msg.textBody, earlier)
  return `<div class="text">${esc(text)}</div>${shownIn === null ? '' : `<p class="note">${esc(note(shownIn))}</p>`}`
}

const STYLE = `
@page { size: A4; margin: 18mm 18mm 20mm; }
* { box-sizing: border-box; }
html { color-scheme: light; }
body { margin: 0; background: #fff; color: #1a1a1a; font: 10pt/1.5 Inter, "Helvetica Neue", Arial, "Liberation Sans", "Noto Sans", sans-serif; overflow-wrap: anywhere; }
h1 { margin: 0 0 10pt; font-size: 17pt; line-height: 1.25; font-weight: 600; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 1.5pt 0; text-align: left; vertical-align: top; }
.facts th { width: 27mm; padding-right: 4mm; font-weight: 400; color: #666; }
.mono td { font: 8.5pt/1.6 ui-monospace, Menlo, "Liberation Mono", "Noto Sans Mono", monospace; }
.mail { margin-top: 16pt; padding-top: 12pt; border-top: 1px solid #bbb; }
.mail h2 { margin: 0 0 4pt; font-size: 11.5pt; font-weight: 600; break-after: avoid; }
.mail .facts { break-inside: avoid; font-size: 9pt; }
.text { margin-top: 10pt; white-space: pre-wrap; orphans: 3; widows: 3; }
.html { margin-top: 10pt; contain: paint; }
.note { margin: 8pt 0 0; font-size: 9pt; font-style: italic; color: #666; }
.files { margin-top: 10pt; font-size: 9pt; break-inside: avoid; }
.files h3 { margin: 0 0 2pt; font-size: 9pt; font-weight: 600; }
.files td { padding: 2.5pt 4mm 2.5pt 0; border-top: 1px solid #e5e5e5; }
.files td + td { width: 45mm; color: #666; }
.files td.size { width: 20mm; padding-right: 0; text-align: right; color: inherit; }
`

/** The printed page, self-contained. */
export function threadHtml({ thread, mailbox, timeZone, locale, exportedAt }: ThreadPdfInput): string {
  const opts = { locale }
  const when = (at: Date) => esc(`${exactWhen(at, timeZone, locale)} (${timeZone})`)
  const { messages } = thread
  const subject = messages[0]!.subject || m.email_inbox_no_subject({}, opts)
  const earlier: PrintedMail[] = []
  const mails = messages.map((msg, i) => {
    const attachments = thread.attachments.get(msg.id)
    if (!attachments) throw new Error(`the thread has no attachment list for mail ${msg.id}`)
    const html =
      `<article class="mail"><h2>${esc(m.email_pdf_mail_of({ number: i + 1, count: messages.length }, opts))}</h2><table class="facts">` +
      row(m.email_inbox_compose_from({}, opts), esc(personFull(msg.from))) +
      (msg.to.length > 0 ? row(m.email_inbox_compose_to({}, opts), people(msg.to)) : '') +
      (msg.cc.length > 0 ? row(m.email_inbox_compose_cc({}, opts), people(msg.cc)) : '') +
      (msg.bcc.length > 0 ? row(m.email_inbox_compose_bcc({}, opts), people(msg.bcc)) : '') +
      // Mail written here has no delivery verdicts: its time is when it was sent.
      row(msg.verdicts === null ? m.email_pdf_sent({}, opts) : m.email_pdf_received({}, opts), when(msg.receivedAt)) +
      row(m.email_inbox_compose_subject({}, opts), esc(msg.subject || m.email_inbox_no_subject({}, opts))) +
      row(m.email_pdf_folder({}, opts), esc(FOLDER_NAMES[msg.folder]({}, opts))) +
      row(m.email_pdf_message_id({}, opts), msg.messageId === null ? esc(m.email_pdf_no_message_id({}, opts)) : esc(`<${msg.messageId}>`), 'mono') +
      `</table>${bodyHtml(msg, earlier, opts)}${attachmentsHtml(attachments, opts)}</article>`
    earlier.push({ number: i + 1, texts: printedTexts(msg.textBody, msg.htmlBody === null ? null : sanitizeMailHtml(msg.htmlBody, { origin: '', images: false, inline: new Map() }).html) })
    return html
  })
  const box = mailbox.displayName ? `${mailbox.displayName} <${mailbox.address}>` : mailbox.address
  return (
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">` +
    `<title>${esc(subject)}</title><style>${STYLE}</style></head><body><header><h1>${esc(subject)}</h1><table class="facts">` +
    row(m.email_inbox_mailbox({}, opts), esc(box)) +
    row(m.email_pdf_mails({}, opts), String(messages.length)) +
    row(m.email_pdf_exported({}, opts), when(exportedAt)) +
    `</table></header>${mails.join('')}</body></html>`
  )
}

export type ThreadPdfDeps = {
  browser?: BrowserProbe
  launch?: (executablePath: string) => Promise<Browser>
}

const launchChromium = async (executablePath: string): Promise<Browser> => {
  const { chromium } = await import('playwright-core')
  return chromium.launch({ headless: true, executablePath })
}

const PAGE_URL = 'https://thread.invalid/'
const RENDER_TIMEOUT_MS = 30_000
/** The printable width of the page (A4 less its margins), in CSS pixels. */
const PRINT_WIDTH_PX = Math.floor(((210 - 36) / 25.4) * 96)

async function print(html: string, footerTemplate: string, deps: ThreadPdfDeps): Promise<Uint8Array<ArrayBuffer>> {
  let executablePath: string
  try {
    executablePath = await requireBrowserExecutable(deps.browser)
  } catch (err) {
    if (err instanceof BrowserUnavailableError) throw new InboxError('unavailable', m.email_pdf_no_browser(), { cause: err })
    throw err
  }
  const browser = await (deps.launch ?? launchChromium)(executablePath)
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: PRINT_WIDTH_PX, height: 1000 }, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(RENDER_TIMEOUT_MS)
    // The page itself is answered here; everything else a mail asks for is refused.
    await page.route('**/*', async (route) => {
      if (route.request().url() === PAGE_URL) await route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
      else await route.abort()
    })
    await page.goto(PAGE_URL, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS })
    // As on screen: a mail's print styles must not hide what the reader shows.
    await page.emulateMedia({ media: 'screen', colorScheme: 'light' })
    await page.evaluate(() => {
      const dropHostRules = (sheet: CSSStyleSheet | CSSGroupingRule) => {
        for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
          const rule = sheet.cssRules[i]!
          if (rule instanceof CSSStyleRule && rule.selectorText.includes(':host')) sheet.deleteRule(i)
          else if (rule instanceof CSSGroupingRule) dropHostRules(rule)
        }
      }
      for (const host of document.querySelectorAll<HTMLElement>('.host')) {
        const box = host.parentElement!
        // Only the page styles the element that holds a mail; a mail cannot take itself out of the page.
        for (const sheet of host.shadowRoot!.styleSheets) dropHostRules(sheet)
        // A mail wider than the page (fixed-width newsletters) is scaled down to fit, never cut off.
        if (box.scrollWidth > box.clientWidth) host.style.zoom = String(box.clientWidth / box.scrollWidth)
        if (box.scrollHeight > box.clientHeight) box.style.minHeight = `${box.scrollHeight}px`
      }
    })
    return new Uint8Array(
      await page.pdf({ printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate, tagged: true }),
    )
  } finally {
    await browser.close()
  }
}

export async function renderThreadPdf(input: ThreadPdfInput, deps: ThreadPdfDeps = {}): Promise<ThreadPdf> {
  assertTimeZone(input.timeZone)
  const { thread, mailbox, timeZone, locale, exportedAt } = input
  const opts = { locale }
  const page = m.email_pdf_page({ page: '\u0001', pages: '\u0002' }, opts)
  const footer =
    '<div style="width:100%;padding:0 18mm;display:flex;justify-content:space-between;font:7.5pt Inter,\'Helvetica Neue\',Arial,\'Liberation Sans\',sans-serif;color:#666">' +
    `<span>${esc(`${mailbox.address} · ${m.email_pdf_exported({}, opts)} ${exactWhen(exportedAt, timeZone, locale)}`)}</span>` +
    `<span>${esc(page).replace('\u0001', '<span class="pageNumber"></span>').replace('\u0002', '<span class="totalPages"></span>')}</span></div>`
  const bytes = await print(threadHtml(input), footer, deps)
  const first = thread.messages[0]!
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(first.receivedAt)
  const subject = (first.subject || m.email_inbox_no_subject({}, opts)).replace(/[\\/:*?"<>|]+/g, ' ')
  return { filename: `${sanitizeFilename(`${day} ${subject}`).slice(0, 120).trim()}.pdf`, mime: 'application/pdf', bytes, messages: thread.messages.length }
}
