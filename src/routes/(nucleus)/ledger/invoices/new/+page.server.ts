import { redirect } from '@sveltejs/kit'
import type { InvoiceSettings, OutDraft } from '$lib/invoices/types'
import { invoiceManager, postedInvoice, refusal } from '$lib/server/invoices/page'
import { germanDay } from '$lib/server/invoices/service'
import { personRun } from '$lib/server/org/person-run'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ locals }) => {
  const user = await invoiceManager(locals)
  const settings = await personRun<InvoiceSettings>(user, 'invoices.settings_get', {})
  const today = germanDay(new Date())
  const due = new Date(`${today}T12:00:00Z`)
  due.setUTCDate(due.getUTCDate() + settings.paymentDays)
  const draft: OutDraft = {
    customer: { name: '', street: '', postcode: '', city: '', country: 'DE' },
    contactId: null,
    issueDate: today,
    serviceFrom: today,
    serviceTo: today,
    dueDate: due.toISOString().slice(0, 10),
    treatment: settings.smallBusiness ? 'small_business' : 'standard',
    lines: [{ description: '', quantity: '1', unit: 'HUR', unitPrice: '', vatRate: settings.smallBusiness ? '0.00' : '19.00' }],
    language: 'de',
  }
  return { settings, today, draft }
}

export const actions: Actions = {
  create: async ({ request, locals }) => {
    const user = await invoiceManager(locals)
    const form = await request.formData()
    let id: string
    try {
      id = (await personRun<{ id: string }>(user, 'invoices.draft_create', postedInvoice(form))).id
      await personRun(user, 'invoices.suggest', { id })
    } catch (err) {
      return refusal('create', err)
    }
    throw redirect(303, `/ledger/invoices/${id}`)
  },
}
