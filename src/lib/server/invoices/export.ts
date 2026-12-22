import { sql } from 'drizzle-orm'
import { strToU8, zipSync, type Zippable } from 'fflate'
import type { InvoiceDetail } from '$lib/invoices/types'
import { archiveReadBlob } from '$lib/server/archive/service'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { appendLedgerEvent } from '$lib/server/ledger/append'
import type { ActorSnapshot } from '$lib/server/ledger/types'
import { germanDay, getInvoice, type InvoiceDeps } from './service'
import { InvoiceError } from './types'

/**
 * A year's invoices as one ZIP for a tax adviser, a bookkeeping program or an audit: every document
 * as archived, and three tables (one row per invoice, per VAT rate, per payment). Semicolons, a
 * comma as decimal mark and a BOM: what Excel in Germany opens as a table.
 */
const BOM = '\uFEFF'

/** One field. Text a spreadsheet would run as a formula gets a leading apostrophe; our own amounts are numbers. */
export function csvField(v: string | null, kind: 'text' | 'amount' = 'text'): string {
  if (v === null) return ''
  if (kind === 'amount') return v.replace('.', ',')
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

type Col = [head: string, value: string | null, kind?: 'text' | 'amount']
function table(rows: Col[][], heads: string[]): string {
  return `${BOM}${[heads.map((h) => csvField(h)), ...rows.map((r) => r.map(([, v, k]) => csvField(v, k)))].map((r) => r.join(';')).join('\r\n')}\r\n`
}

const partyOf = (d: InvoiceDetail) => d.out?.customer ?? d.in?.supplier ?? null
const base = (d: InvoiceDetail): Col[] => [
  ['Richtung', d.direction === 'out' ? 'Ausgang' : 'Eingang'],
  ['Rechnungsnummer', d.number],
  ['Rechnungsdatum', d.issueDate],
  [d.direction === 'out' ? 'Kunde' : 'Lieferant', d.counterparty],
]
const BASE_HEADS = ['Richtung', 'Rechnungsnummer', 'Rechnungsdatum', 'Geschäftspartner']

/** A file name a ZIP can hold on every system. */
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^\.+/, '_').slice(0, 120)

export async function exportYear(deps: InvoiceDeps, actor: ActorSnapshot, year: number): Promise<{ bytes: Uint8Array; filename: string; invoices: number; openDrafts: number }> {
  const ids = rowsFromDbExecute<{ id: string; status: string }>(
    await deps.db.execute(sql`SELECT id, status FROM invoices WHERE extract(year FROM issue_date) = ${year} ORDER BY direction DESC, issue_date, number, created_at, id`),
  )
  const final = ids.filter((r) => r.status !== 'draft')
  const openDrafts = ids.length - final.length
  if (final.length === 0) throw new InvoiceError('not_found', `there are no finished or recorded invoices dated ${year}`)

  const files: Zippable = {}
  const invoices: Col[][] = []
  const rates: Col[][] = []
  const payments: Col[][] = []
  for (const { id } of final) {
    const d = await getInvoice(deps, id)
    if (!d.archiveDocumentId) throw new Error(`invoice ${id} is final without an archived document`)
    const doc = await archiveReadBlob(deps, d.archiveDocumentId)
    const folder = d.direction === 'out' ? 'Ausgangsrechnungen' : 'Eingangsrechnungen'
    // A corrected record points at the same file as its cancelled one: the archive id keeps names apart, the file once.
    const path = `${folder}/${safeName([d.issueDate, d.number, d.counterparty, d.archiveDocumentId.slice(0, 8)].filter(Boolean).join(' '))}.${safeName(doc.filename.split('.').pop() ?? 'bin')}`
    files[path] = [doc.bytes, { level: 0 }]
    const party = partyOf(d)
    invoices.push([
      ...base(d),
      ['Art', d.kind === 'cancellation' ? 'Storno' : 'Rechnung'],
      ['Status', d.status === 'cancelled' ? 'storniert' : 'gültig'],
      ['Land', party?.country ?? null],
      ['USt-IdNr.', party?.vatId ?? null],
      ['Leistung von', d.out?.serviceFrom ?? d.in?.serviceFrom ?? null],
      ['Leistung bis', d.out?.serviceTo ?? d.in?.serviceTo ?? null],
      ['Fällig', d.dueDate],
      ['Umsatzsteuer-Fall', d.out?.treatment ?? d.in?.treatment ?? null],
      ['Kategorie', d.category],
      ['Währung', d.currency],
      ['Netto', d.net, 'amount'],
      ['Steuer', d.tax, 'amount'],
      ['Brutto', d.gross, 'amount'],
      ['Bezahlt', d.paid, 'amount'],
      ['Offen', d.open, 'amount'],
      ['Abgelegt am', d.filedAt ? germanDay(new Date(d.filedAt)) : null],
      ['Datei', path],
    ])
    for (const r of d.byRate) rates.push([...base(d), ['Steuersatz', r.rate, 'amount'], ['Netto', r.net, 'amount'], ['Steuer', r.tax, 'amount'], ['Brutto', r.gross, 'amount']])
    for (const p of d.payments) {
      payments.push([...base(d), ['Gezahlt am', p.paidOn], ['Betrag', p.amount, 'amount'], ['Währung', d.currency], ['Konto', p.account], ['Notiz', p.note], ['Rückbuchung', p.reversesId ? 'ja' : null]])
    }
  }
  const heads = (r: Col[][], rest: string[]) => [...BASE_HEADS, ...(r[0]?.slice(4).map(([h]) => h) ?? rest)]
  files['rechnungen.csv'] = strToU8(table(invoices, heads(invoices, [])))
  files['steuersaetze.csv'] = strToU8(table(rates, heads(rates, ['Steuersatz', 'Netto', 'Steuer', 'Brutto'])))
  files['zahlungen.csv'] = strToU8(table(payments, heads(payments, ['Gezahlt am', 'Betrag', 'Währung', 'Konto', 'Notiz', 'Rückbuchung'])))
  files['LIESMICH.txt'] = strToU8(
    [
      `Rechnungen ${year}`,
      '',
      `${final.length} Rechnungen nach Rechnungsdatum, dazu ihre Zahlungen (auch aus anderen Jahren).`,
      ...(openDrafts ? [`${openDrafts} Entwürfe mit Datum ${year} sind nicht enthalten.`] : []),
      'Ausgangsrechnungen/ und Eingangsrechnungen/ enthalten die Belege unverändert aus dem Archiv.',
      'rechnungen.csv: eine Zeile je Rechnung. steuersaetze.csv: eine Zeile je Steuersatz. zahlungen.csv: eine Zeile je Zahlung.',
      'Kategorien und Umsatzsteuer-Fälle hat eine Person im Unternehmen ausgewählt.',
      '',
    ].join('\r\n'),
  )
  await appendLedgerEvent(deps.db, { ledger: 'invoices', actor, kind: 'exported', subjectId: null, payload: { year, invoices: final.length, openDrafts } })
  return { bytes: zipSync(files), filename: `rechnungen-${year}.zip`, invoices: final.length, openDrafts }
}
