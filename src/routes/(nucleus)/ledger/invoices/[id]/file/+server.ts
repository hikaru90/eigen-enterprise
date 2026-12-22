import { error } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { invoiceManager } from '$lib/server/invoices/page'
import { personRun } from '$lib/server/org/person-run'
import type { RequestHandler } from './$types'

/** An invoice's file through invoices.file: PDFs and pictures open in the browser, anything else downloads. */
const INLINE = /^(application\/pdf|image\/(png|jpeg))$/

export const GET: RequestHandler = async ({ locals, params }) => {
  const user = await invoiceManager(locals)
  let file: { filename: string; mime: string; base64: string }
  try {
    file = await personRun(user, 'invoices.file', { id: params.id })
  } catch (err) {
    if (err instanceof KernelError) error(err.code === 'data_not_found' ? 404 : 400, err.message)
    throw err
  }
  const bytes = Buffer.from(file.base64, 'base64')
  const ascii = file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `${INLINE.test(file.mime) ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  })
}
