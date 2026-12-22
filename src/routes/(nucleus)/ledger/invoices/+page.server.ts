import type { Actions, PageServerLoad } from './$types'
import { fail, redirect } from '@sveltejs/kit'
import type { InvoiceListItem, InvoiceSettings } from '$lib/invoices/types'
import type { InvoiceSummaryView } from '$lib/kernel/invoice-tools'
import type { PlanUsage } from '$lib/plan/plan'
import { invoiceManager, refusal } from '$lib/server/invoices/page'
import { fileKind, germanDay } from '$lib/server/invoices/service'
import { personRun } from '$lib/server/org/person-run'

/**
 * Business ledger › Invoices: received and sent, what is open and what waits for a check. Every read
 * and write runs through the invoices.* registry tools as the signed-in person.
 */
const STATES = { draft: { status: 'draft' }, open: { open: true }, settled: { open: false }, unfiled: { filed: false } } as const
type State = keyof typeof STATES

export const load: PageServerLoad = async ({ locals, url }) => {
  const user = await invoiceManager(locals)
  const sp = url.searchParams
  const direction = sp.get('tab') === 'out' ? ('out' as const) : ('in' as const)
  const state = sp.get('state') && Object.hasOwn(STATES, sp.get('state')!) ? (sp.get('state') as State) : null
  const year = /^\d{4}$/.test(sp.get('year') ?? '') ? Number(sp.get('year')) : null
  const q = sp.get('q')?.trim() ?? ''
  const offset = /^\d{1,6}$/.test(sp.get('offset') ?? '') ? Number(sp.get('offset')) : 0
  const [list, settings, plan] = await Promise.all([
    personRun<{ items: InvoiceListItem[]; nextOffset: number | null; summary: InvoiceSummaryView }>(user, 'invoices.list', {
      direction,
      ...(state ? STATES[state] : {}),
      ...(year ? { year } : {}),
      ...(q ? { q } : {}),
      limit: 50,
      offset,
    }),
    personRun<InvoiceSettings>(user, 'invoices.settings_get', {}),
    personRun<PlanUsage>(user, 'settings.plan_get', {}),
  ])
  const thisYear = Number(germanDay(new Date()).slice(0, 4))
  const empty = sp.get('empty')
  return { exportEmpty: /^\d{4}$/.test(empty ?? '') ? empty : null, direction, filters: { state, year, q }, ...list, years: [0, 1, 2, 3, 4].map((n) => thisYear - n), setUp: settings.seller !== null, ledgerIncluded: plan.ledger }
}

export const actions: Actions = {
  receive: async ({ request, locals }) => {
    const user = await invoiceManager(locals)
    const files = (await request.formData()).getAll('file').filter((f): f is File => f instanceof File && f.size > 0)
    if (files.length === 0) return fail(400, { action: 'receive', kind: 'missing_file' as const })
    let last = ''
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!fileKind(bytes)) return fail(400, { action: 'receive', kind: 'wrong_file' as const })
      try {
        last = (await personRun<{ id: string }>(user, 'invoices.receive', { filename: file.name, base64: Buffer.from(bytes).toString('base64') })).id
      } catch (err) {
        return refusal('receive', err)
      }
    }
    // One file: straight to checking it. Several: they wait in the list.
    if (files.length === 1) throw redirect(303, `/ledger/invoices/${last}`)
    return { action: 'receive' }
  },
}
