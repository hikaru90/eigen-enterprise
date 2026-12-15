import type { RequestHandler } from './$types'
import { createReadStream } from 'node:fs'
import { appendFile, mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { error, json, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { importDir, liveImportPort } from '$lib/server/import/company/live'

/**
 * Settings → Export → Import: the browser sends the export archive here in parts (each under the
 * server's request size limit), in order; the last part starts the import exactly like
 * kernel.import_company_start (the CLI and the agent send the archive to that tool). Owner or admin,
 * signed in. Headers: `x-upload-id` (a uuid the page made), `x-offset` (bytes already sent),
 * `x-final: 1` on the last part.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const POST: RequestHandler = async ({ locals, request }) => {
  if (!locals.user) redirect(302, '/login')
  if (!(await liveImportPort.isAdmin(locals.user.id))) error(403, 'Only the owner or an admin can import a company.')
  const uploadId = request.headers.get('x-upload-id') ?? ''
  const offset = Number(request.headers.get('x-offset') ?? 'NaN')
  if (!UUID.test(uploadId) || !Number.isSafeInteger(offset) || offset < 0) error(400, 'x-upload-id (uuid) and x-offset (bytes sent so far) are required.')
  const dir = join(importDir(), 'uploads')
  await mkdir(dir, { recursive: true })
  const part = join(dir, `${uploadId}.part`)
  const have = await stat(part).then((s) => s.size, () => 0)
  if (have !== offset) error(409, `This upload has ${have} bytes; the part says it starts at ${offset}. Start the upload again.`)
  await appendFile(part, new Uint8Array(await request.arrayBuffer()))
  if (request.headers.get('x-final') !== '1') return json({ received: (await stat(part)).size })
  try {
    return json({ import: await liveImportPort.start(locals.user.id, createReadStream(part)) })
  } catch (err) {
    if (err instanceof KernelError) error(err.code === 'invalid_input' ? 422 : 409, err.message)
    throw err
  } finally {
    await rm(part, { force: true })
  }
}
