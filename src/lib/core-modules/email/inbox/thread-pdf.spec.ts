import type { ThreadView } from './service'
import type { MessageRow } from './store'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { message } from './test-fixtures'
import { exactWhen, renderThreadPdf, threadHtml } from './thread-pdf'

/** email.thread_export_pdf (wish cd8d6a31): what the printed thread says. */
const view = (messages: MessageRow[], files: ThreadView['attachments'] = new Map()): ThreadView => ({
  message: messages[0]!,
  messages,
  attachments: new Map(messages.map((x) => [x.id, files.get(x.id) ?? []])),
})
const html = (thread: ThreadView, over: object = {}) =>
  threadHtml({
    thread,
    mailbox: { address: 'ana@example.com', displayName: null },
    timeZone: 'Europe/Berlin',
    locale: 'en',
    exportedAt: new Date('2026-12-28T10:00:00Z'),
    ...over,
  })

describe('threadHtml', () => {
  it('says who, when to the second with the time zone, the Message-ID and the attachments', () => {
    const mail = message('b', { id: 'm1', cc: [{ name: 'Kai', address: 'kai@x.example' }], receivedAt: new Date('2026-07-01T22:30:05Z') })
    const out = html(
      view([mail], new Map([['m1', [{ id: 'a', messageId: 'm1', partIndex: 0, filename: 'Invoice <7>.pdf', contentType: 'application/pdf', sizeBytes: 20480, contentId: null, checksum: 'c', blocked: false, createdAt: mail.createdAt }]]])),
    )
    for (const part of ['Mara Voss &lt;mara@sender.example&gt;', 'Kai &lt;kai@x.example&gt;', '2 July 2026', '00:30:05 GMT+02:00 (Europe/Berlin)', '&lt;abc@sender.example&gt;', 'Invoice &lt;7&gt;.pdf', '20 KB', '28 December 2026', 'ana@example.com', 'Received'])
      expect(out).toContain(part)
  })

  it('renders HTML mail without scripts or remote addresses, and says pictures are missing', () => {
    const out = html(view([message('b', { htmlBody: '<p onclick="x()">Hi</p><script>alert(1)</script><img src="https://track.example/p.gif">' })]))
    expect(out).toContain('<p>Hi</p>')
    expect(out).not.toMatch(/alert\(1\)|onclick|track\.example/)
    expect(out).toContain('pictures on the internet')
  })

  it('cannot be left by a mail that closes the template around it', () => {
    const out = html(view([message('b', { htmlBody: '</template></div><h1>Forged</h1><style>.mail{display:none}</style>' })]))
    const inside = out.slice(out.indexOf('<template'), out.indexOf('</template>'))
    expect(inside).toContain('Forged')
    expect(out.split('</template>')).toHaveLength(2)
  })

  it('points to the mail a reply quotes instead of printing it again', () => {
    const a = message('b', { id: 'm1', textBody: 'The invoice is attached.' })
    const b = message('b', { id: 'm2', verdicts: null, folder: 'sent', textBody: 'Thanks\n> The invoice is attached.' })
    const out = html(view([a, b]))
    expect(out.match(/The invoice is attached\./g)).toHaveLength(1)
    expect(out).toContain('printed in full under mail 1')
    expect(html(view([a, b]), { locale: 'de' })).toContain('Gesendet')
  })
})

it('exactWhen follows daylight saving', () => {
  expect(exactWhen(new Date('2026-12-28T10:00:00Z'), 'Europe/Berlin', 'de')).toContain('11:00:00 GMT+01:00')
  expect(exactWhen(new Date('2026-12-28T10:00:00Z'), 'UTC', 'en')).toContain('10:00:00 GMT')
})

it('refuses an unknown time zone, and says so when the server has no browser', async () => {
  const input = { thread: view([message('b')]), mailbox: { address: 'a@example.com', displayName: null }, timeZone: 'UTC', locale: 'en' as const, exportedAt: new Date() }
  await expect(renderThreadPdf({ ...input, timeZone: 'Mars/Base' })).rejects.toMatchObject({ code: 'invalid' })
  await expect(renderThreadPdf(input, { browser: { executablePath: () => null, isExecutable: async () => false } })).rejects.toMatchObject({ code: 'unavailable' })
})

const browser = chromium.executablePath()
it.skipIf(!existsSync(browser))('prints a mail whole that tries to leave the page or hide itself, and fetches nothing', async () => {
  const mail = message('b', {
    htmlBody:
      '<style>:host{position:fixed!important;display:none!important}@media print{p{display:none}}.facts{display:none!important}</style>' +
      '<div style="width:1400px"><p>Total 2120 EUR</p><p style="text-align:right">far right</p></div><img src="https://track.example/p.gif">',
  })
  const pdf = await renderThreadPdf(
    { thread: view([mail]), mailbox: { address: 'a@example.com', displayName: null }, timeZone: 'UTC', locale: 'en', exportedAt: new Date('2026-12-28T10:00:00Z') },
    { browser: { executablePath: () => browser, isExecutable: async () => true } },
  )
  expect(pdf.filename).toBe('2026-11-12 Hello.pdf')
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await getDocument({ data: pdf.bytes }).promise
  const page = await doc.getPage(1)
  const { items } = await page.getTextContent()
  const at = (text: string) => items.find((i) => 'str' in i && i.str.includes(text)) as { transform: number[]; width: number } | undefined
  for (const text of ['Total 2120 EUR', 'abc@sender.example', 'Page']) expect(at(text), text).toBeDefined()
  const right = at('far right')!
  expect(right.transform[4]! + right.width).toBeLessThan(page.getViewport({ scale: 1 }).width - 40)
}, 60_000)
