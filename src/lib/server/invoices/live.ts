import type { InvoicesPort } from '$lib/kernel/invoice-tools'
import type { InDraft } from '$lib/invoices/types'
import { liveArchiveDeps } from '$lib/server/archive/live'
import { archiveReadBlob } from '$lib/server/archive/service'
import type { ActorSnapshot } from '$lib/server/ledger/types'
import { buildCii, buildInvoicePdf, EInvoiceError, readEInvoice } from './einvoice'
import { exportYear } from './export'
import { proposeIn, proposeOut, readFile, type Ask, type ReadDeps } from './read'
import * as s from './service'

export function liveInvoiceDeps(): s.InvoiceDeps {
  return {
    ...liveArchiveDeps(),
    eInvoice: {
      buildXml: (inv) => buildCii(inv),
      buildPdf: (inv, xml) => buildInvoicePdf(inv, xml),
    },
  }
}

const ask =
  (userId: string): Ask =>
  async (kind, input) => {
    const { decide } = await import('$lib/server/decisions/decide')
    const r = await decide(kind, input, { requestedBy: userId, judge: { none: true } })
    if (r.outcome !== 'decided') throw new Error(`${kind.id} gave no answer (${r.outcome})`)
    return { choice: r.choice, confidence: r.confidence, distribution: r.distribution, decisionId: r.decisionId }
  }

const negated = (n: string) => (n.startsWith('-') ? n.slice(1) : /[1-9]/.test(n) ? `-${n}` : n)

const readDeps = (userId: string): ReadDeps => ({
  ask: ask(userId),
  pdfLines: async (bytes) => {
    const { pdfLines, unreadable } = await import('./pdf-lines')
    try {
      return await pdfLines(bytes)
    } catch (err) {
      const broken = unreadable(err)
      if (!broken) throw err
      return { broken }
    }
  },
  readEInvoice: async (bytes, mime) => {
    try {
      const e = await readEInvoice(bytes, mime)
      if (!e) return null
      // A credit note states its amounts without a minus; in our books it takes away.
      const record: InDraft = e.isCreditNote ? { ...e.record, amounts: e.record.amounts.map((a) => ({ rate: a.rate, net: negated(a.net), tax: negated(a.tax), gross: negated(a.gross) })) } : e.record
      const text = e.xml.replace(/<[^>]*>/g, '\n').replace(/&amp;/g, '&').replace(/\s*\n\s*/g, '\n').trim()
      return { record, problems: [...e.problems, ...(e.isCreditNote ? ['credit_note'] : [])], text: [...e.exemptionReasons, text].join('\n') }
    } catch (err) {
      if (err instanceof EInvoiceError) return { broken: err.code }
      throw err
    }
  },
})

/** Clef's failures are on the invoice (suggestions_unavailable) and in the log, never only swallowed. */
function report(id: string, errors: unknown[]): boolean {
  for (const err of errors) console.error(`[invoices] Clef gave no answer for invoice ${id}:`, err)
  return errors.length > 0
}

/** Reads the archived file: fields into the untouched draft, proposals next to it. */
async function readAndPropose(deps: s.InvoiceDeps, actor: ActorSnapshot, id: string): Promise<void> {
  const [detail, settings] = await Promise.all([s.getInvoice(deps, id), s.invoiceSettings(deps.db)])
  if (detail.status !== 'draft') return
  if (detail.out) {
    const p = await proposeOut(ask(actor.id), detail.out, settings.smallBusiness)
    await s.saveSuggestions(deps, actor, id, p.suggestions, report(id, p.errors))
    return
  }
  const file = await archiveReadBlob(deps, detail.archiveDocumentId!)
  const read = await readFile(readDeps(actor.id), file.bytes, file.mime, { vatId: settings.seller?.vatId, vatFree: settings.smallBusiness })
  if (detail.readFrom === null) await s.applyRead(deps, actor, id, read)
  const draft = detail.readFrom === null ? read.draft : detail.in!
  const p = await proposeIn(ask(actor.id), draft, read.text, settings.smallBusiness)
  await s.saveSuggestions(deps, actor, id, { ...read.suggestions, ...p.suggestions }, report(id, [...read.errors, ...p.errors]))
}

/** The kernel's invoice tools over the live database, archive and Clef (invoice-tools.ts). */
export const liveInvoicesPort: InvoicesPort = {
  member: async (userId) => (await import('$lib/server/archive/live')).liveArchivePort.member(userId),
  assertLedger: async () => (await import('$lib/server/plan')).planGate.assertLedger(),
  list: (input) => s.listInvoices(liveInvoiceDeps(), input),
  summary: () => s.invoiceSummary(liveInvoiceDeps()),
  get: (id) => s.getInvoice(liveInvoiceDeps(), id),
  file: (id) => s.invoiceFile(liveInvoiceDeps(), id),
  settings: () => s.invoiceSettings(liveInvoiceDeps().db),
  setSettings: (actor, input) => s.setInvoiceSettings(liveInvoiceDeps(), actor, input),
  createDraft: (actor, input) => s.createOutDraft(liveInvoiceDeps(), actor, input),
  updateDraft: (actor, id, direction, input) => s.updateDraft(liveInvoiceDeps(), actor, id, direction, input),
  discard: (actor, id, reason) => s.discardDraft(liveInvoiceDeps(), actor, id, reason),
  finalize: (actor, id, approved) => s.finalizeInvoice(liveInvoiceDeps(), actor, id, approved),
  cancel: (actor, id, reason) => s.cancelInvoice(liveInvoiceDeps(), actor, id, reason),
  receive: async (actor, input) => {
    const deps = liveInvoiceDeps()
    const r = await s.receiveInvoice(deps, actor, input)
    if (!r.existing) await readAndPropose(deps, actor, r.id)
    return { id: r.id, existing: r.existing }
  },
  suggest: (actor, id) => readAndPropose(liveInvoiceDeps(), actor, id),
  record: (actor, id, approved) => s.recordInvoice(liveInvoiceDeps(), actor, id, approved),
  addPayment: (actor, id, input) => s.addPayment(liveInvoiceDeps(), actor, id, input),
  reversePayment: (actor, paymentId, reason) => s.reversePayment(liveInvoiceDeps(), actor, paymentId, reason),
  setFiled: (actor, ids, filed) => s.setFiled(liveInvoiceDeps(), actor, ids, filed),
  export: (actor, year) => exportYear(liveInvoiceDeps(), actor, year),
}
