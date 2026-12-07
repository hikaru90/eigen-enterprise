import type { AccessLevel, GrantSubject } from './access-port'
import { error, json, type RequestEvent } from '@sveltejs/kit'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import { AppBusyError } from './app-preview'
import { DriveError, formatBytes, UploadConflictError, type Actor, type ItemType } from './service'

/**
 * The Drive HTTP seam: who is asking (signed-in person only — fail closed),
 * and DriveError → status. Pages and /api/drive/* routes share it.
 */

export const DRIVE_STATUS: Record<DriveError['code'], number> = {
  not_found: 404,
  forbidden: 403,
  invalid: 400,
  too_large: 413,
  locked: 409,
  conflict: 409,
  unavailable: 503,
  upstream: 502,
  busy: 409,
}

/** A DriveError as the JSON body the browser client reads: the sentence, the code, and its structured context. */
export function driveErrorBody(err: DriveError): Record<string, unknown> {
  return {
    error: err.message,
    code: err.code,
    ...(err.holder ? { holder: err.holder } : {}),
    ...(err instanceof AppBusyError ? { running: err.running } : {}),
    ...(err instanceof UploadConflictError ? { existing: err.existing } : {}),
  }
}

export function requestActor(event: Pick<RequestEvent, 'locals'>): Actor {
  const user = event.locals.user
  if (!user) error(401, 'Sign in to use Drive.')
  return { kind: 'user', userId: user.id }
}

/** Runs a JSON API handler: DriveError becomes { error } with its status; anything else is a real failure (500). */
export async function driveJson(run: () => Promise<unknown>): Promise<Response> {
  try {
    return json((await run()) ?? { ok: true })
  } catch (err) {
    if (err instanceof DriveError) return json(driveErrorBody(err), { status: DRIVE_STATUS[err.code] })
    // The plan's storage is used up: its sentence says how much and what to do.
    if (err instanceof KernelError && err.code === 'plan_limit') return json({ error: err.message, code: 'too_large' }, { status: 413 })
    throw err
  }
}

/** For page loads: DriveError becomes the matching SvelteKit error page. */
export async function drivePage<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof DriveError) error(DRIVE_STATUS[err.code], err.message)
    throw err
  }
}

export function itemType(raw: string): ItemType {
  if (raw === 'folder' || raw === 'file') return raw
  throw new DriveError('not_found', 'No such item.')
}

const level = z.enum(['view', 'edit', 'manage'])
const subject = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), userId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('group'), groupId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('company') }).strict(),
])
export const grantsBody = z.object({ grants: z.array(z.object({ subject, level }).strict()) }).strict()

/** A batch of items to archive (the suggestions the person kept ticked). */
export const archiveBody = z
  .object({ items: z.array(z.object({ type: z.enum(['file', 'folder']), id: z.string().min(1) }).strict()).min(1).max(100) })
  .strict()
/** The selection bar's acts (several items at once; the UI sends a larger selection in chunks of 100). */
const selectedItems = z.array(z.object({ type: z.enum(['file', 'folder']), id: z.string().min(1) }).strict()).min(1).max(100)
export const batchBody = z.object({ items: selectedItems }).strict()
export const batchMoveBody = z.object({ items: selectedItems, folderId: z.string().min(1).nullable() }).strict()
export const batchShareBody = z.object({ items: selectedItems, grants: grantsBody.shape.grants.min(1) }).strict()
export const suggestBody = z.object({ olderThanDays: z.number().int() }).strict()
export type GrantEntry = { subject: GrantSubject; level: AccessLevel }

export async function parseBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    throw new DriveError('invalid', 'The request body is not JSON.')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new DriveError('invalid', parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '))
  return parsed.data
}

/**
 * Refuses a body whose Content-Length is over `limit` before a byte is read
 * (413, too_large; the sentence names `fileLimit`, the size people know). A
 * request without Content-Length is read as before: the adapter's body limit
 * (BODY_SIZE_LIMIT) caps it.
 */
export function refuseOversizeBody(request: Request, limit: number, fileLimit = limit): void {
  const declared = request.headers.get('content-length')
  if (declared === null) return
  const length = Number(declared)
  if (Number.isSafeInteger(length) && length > limit)
    throw new DriveError('too_large', `That upload is ${formatBytes(length)}; files can be at most ${formatBytes(fileLimit)}.`)
}
