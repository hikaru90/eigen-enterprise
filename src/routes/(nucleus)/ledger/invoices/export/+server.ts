import { error, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { invoiceManager } from '$lib/server/invoices/page'
import { personRun } from '$lib/server/org/person-run'
import type { RequestHandler } from './$types'

/** A year's invoices as a ZIP, through invoices.export as the signed-in person. */
export const GET: RequestHandler = async ({ locals, url }) => {
  const user = await invoiceManager(locals)
  const year = url.searchParams.get('year') ?? ''
  if (!/^\d{4}$/.test(year)) error(400, 'year')
  let file: { filename: string; mime: string; base64: string }
  try {
    file = await personRun(user, 'invoices.export', { year: Number(year) })
  } catch (err) {
    if (err instanceof KernelError && err.code === 'data_not_found') throw redirect(303, '/ledger/invoices?export=empty')
    throw err
  }
  return new Response(new Uint8Array(Buffer.from(file.base64, 'base64')), {
    headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.filename}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' },
  })
}
