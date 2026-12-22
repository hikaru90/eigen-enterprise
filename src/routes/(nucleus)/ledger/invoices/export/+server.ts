import type { RequestHandler } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { liveInvoicesPort } from '$lib/server/invoices/live'
import { invoiceManager } from '$lib/server/invoices/page'
import { InvoiceError } from '$lib/server/invoices/types'

/** A year's invoices as a ZIP (invoices.export), read directly: a download has no size limit, a tool answer has. */
export const GET: RequestHandler = async ({ locals, url }) => {
  const user = await invoiceManager(locals)
  const year = url.searchParams.get('year') ?? ''
  if (!/^\d{4}$/.test(year)) error(400, 'year')
  const member = await liveInvoicesPort.member(user.id)
  if (!member) error(403, 'Not a member.')
  try {
    const file = await liveInvoicesPort.export({ id: user.id, kind: 'human', name: member.name }, Number(year))
    return new Response(new Uint8Array(file.bytes), {
      headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${file.filename}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    if (err instanceof InvoiceError && err.code === 'not_found') throw redirect(303, `/ledger/invoices?empty=${year}`)
    throw err
  }
}
