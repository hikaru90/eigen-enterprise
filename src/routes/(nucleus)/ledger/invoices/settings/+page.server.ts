import type { InvoiceSettings, Seller } from '$lib/invoices/types'
import { formText, invoiceManager, refusal } from '$lib/server/invoices/page'
import { personRun } from '$lib/server/org/person-run'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ locals }) => ({ settings: await personRun<InvoiceSettings>(await invoiceManager(locals), 'invoices.settings_get', {}) })

const OPTIONAL = ['vatId', 'taxNumber', 'email', 'contactName', 'phone', 'iban', 'bic', 'bankName', 'registerInfo'] as const

export const actions: Actions = {
  save: async ({ request, locals }) => {
    const user = await invoiceManager(locals)
    const f = await request.formData()
    const seller: Seller = { name: formText(f, 'name'), street: formText(f, 'street'), postcode: formText(f, 'postcode'), city: formText(f, 'city'), country: formText(f, 'country') || 'DE' }
    for (const k of OPTIONAL) if (formText(f, k)) seller[k] = formText(f, k)
    try {
      await personRun(user, 'invoices.settings_set', { seller, smallBusiness: formText(f, 'smallBusiness') === 'on', numberPrefix: formText(f, 'numberPrefix'), paymentDays: Number(formText(f, 'paymentDays')) })
      return { action: 'save' }
    } catch (err) {
      return refusal('save', err)
    }
  },
}
