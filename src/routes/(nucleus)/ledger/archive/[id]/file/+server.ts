import type { RequestHandler } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { personRun } from '$lib/server/org/person-run'

/**
 * An archived document's file (or one rendition, `?rendition=<id>`), read through archive.file as the
 * signed-in person. PDFs and images open in the browser (the detail page previews them); anything
 * else downloads.
 */

const INLINE = /^(application\/pdf|image\/(png|jpeg|gif|webp))$/

export const GET: RequestHandler = async ({ locals, params, url }) => {
  if (!locals.user) throw redirect(302, '/login')
  const renditionId = url.searchParams.get('rendition')
  let file: { filename: string; mime: string; size: number; base64: string }
  try {
    file = await personRun(locals.user, 'archive.file', { id: params.id, ...(renditionId ? { renditionId } : {}) })
  } catch (err) {
    if (err instanceof KernelError && err.code === 'permission_denied') error(403, err.message)
    throw err
  }
  const bytes = Buffer.from(file.base64, 'base64')
  const disposition = INLINE.test(file.mime) ? 'inline' : 'attachment'
  const ascii = file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  })
}
