import type { RequestEvent } from '@sveltejs/kit'
import { json } from '@sveltejs/kit'
import type { z } from 'zod'
import { MailNotConfiguredError, MailSetupError } from '../company-mail'
import { AudienceError } from '../../../../../modules/email/platform/flows/service'
import { EmailPlatformError } from '../../../../../modules/email/platform/service'
import { TemplateError, TemplateRenderError } from '../../../../../modules/email/platform/templates/service'

/**
 * Owlery's public REST API v1 (/api/v1/emails, /contactBooks, /domains) on
 * eigenEnterprise: the same paths and shapes, so an Owlery client works
 * unchanged, behind eigenEnterprise's API keys (decision log, plan/progress.md
 * 2026-12-10). Errors keep Owlery's shape: { error: { message, code, details? } }.
 */

export class V1Error extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'V1Error'
  }
}

export function v1Json(status: number, body: unknown, headers?: Record<string, string>): Response {
  return json(body, { status, ...(headers ? { headers } : {}) })
}

export function v1ErrorBody(e: V1Error): { error: { message: string; code: string; details?: unknown } } {
  return { error: { message: e.message, code: e.code, ...(e.details !== undefined ? { details: e.details } : {}) } }
}

/**
 * The thrown problem as a v1 answer. Each error class is the service saying
 * which kind of problem it is (never read from its wording): the owner's input
 * (400), a template that is not there (404) or cannot render (422), mail not
 * set up (503), Amazon refusing (502). Anything else is a real error.
 */
export function v1ErrorOf(err: unknown): V1Error | null {
  if (err instanceof V1Error) return err
  if (err instanceof TemplateRenderError) return new V1Error(422, err.message, 'TEMPLATE_INVALID', { missing: err.missing, problems: err.problems })
  if (err instanceof TemplateError) return new V1Error(404, err.message, 'TEMPLATE_NOT_FOUND')
  if (err instanceof AudienceError || err instanceof EmailPlatformError) return new V1Error(400, err.message, 'BAD_REQUEST')
  if (err instanceof MailNotConfiguredError) return new V1Error(503, err.message, 'MAIL_NOT_CONFIGURED')
  if (err instanceof MailSetupError) return new V1Error(502, err.message, 'DELIVERY_FAILED')
  return null
}

/** Runs a v1 handler; known problems become Owlery-shaped JSON errors. */
export async function v1Run(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (err) {
    const e = v1ErrorOf(err)
    if (!e) throw err
    return v1Json(e.status, v1ErrorBody(e))
  }
}

/** Zod issues as { field: message } (an unknown field is named as such). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const k of issue.keys) fields[k] = 'unknown field'
      continue
    }
    const path = issue.path.length > 0 ? issue.path.join('.') : 'body'
    fields[path] ??= issue.message
  }
  return fields
}

export function parseInput<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new V1Error(400, 'Validation failed', 'VALIDATION_ERROR', { fields: fieldErrors(parsed.error) })
  return parsed.data
}

export async function readBody(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    throw new V1Error(400, 'Invalid JSON body', 'BAD_REQUEST')
  }
}

export async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  return parseInput(schema, await readBody(request))
}

/** A path id the v1 routes look up (ids are UUIDs); anything else is a 404 without a query. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type V1Key = {
  id: string
  name: string
  userId: string
  isAdmin: boolean
  /** The one sender domain the key is limited to (Settings › API keys); null / absent = any. */
  mailDomain?: string | null
}

export type V1AuthDeps = {
  /** The (active) key's mail scopes (src/lib/server/api-keys/mail-scopes.ts); null for an unknown or revoked key. */
  scopes(keyId: string): Promise<{ mailSend: boolean; mailManage: boolean; mailDomain?: string | null } | null>
  isAdmin(userId: string): Promise<boolean>
}

/**
 * Who calls: an API key (Authorization: Bearer eigen_…). Mail (/emails) needs
 * "Can send mail" (Email › API; an app's injected key has only this). Contact
 * books, contacts and domains need "Can manage mail" (Owlery's FULL permission,
 * Settings › API keys) on a key of the owner or an admin, as on the Email pages.
 */
export async function requireV1Key(
  deps: V1AuthDeps,
  locals: Pick<App.Locals, 'apiKeyAuth' | 'user'>,
  opts: { manage: boolean },
): Promise<V1Key> {
  const key = locals.apiKeyAuth
  const user = locals.user
  if (!key || !user) throw new V1Error(401, 'Missing or invalid Authorization header: send Authorization: Bearer <API key>.', 'UNAUTHORIZED')
  const scopes = await deps.scopes(key.id)
  if (!scopes) throw new V1Error(401, 'This API key is revoked.', 'UNAUTHORIZED')
  const isAdmin = await deps.isAdmin(user.id)
  if (opts.manage) {
    if (!scopes.mailManage) {
      throw new V1Error(403, 'This key may not manage contact books, contacts or domains: the owner ticks "Can manage mail" for it under Settings › API keys.', 'FORBIDDEN')
    }
    if (!isAdmin) throw new V1Error(403, 'Only a key of the owner or an admin can manage contact books, contacts and domains.', 'FORBIDDEN')
  } else if (!scopes.mailSend) {
    throw new V1Error(403, 'This key may not use the mail API: the owner ticks "Can send mail" for it under Email › API.', 'FORBIDDEN')
  }
  return { id: key.id, name: key.name, userId: user.id, isAdmin, mailDomain: scopes.mailDomain ?? null }
}

/** The live auth deps (the one key-scope read every mail API shares, the member roles). */
export async function liveV1Auth(): Promise<V1AuthDeps> {
  const [{ mailKeyScopes }, { isUserAdmin }] = await Promise.all([import('$lib/server/api-keys/mail-scopes'), import('$lib/server/auth/user-role')])
  return { scopes: mailKeyScopes, isAdmin: isUserAdmin }
}

/**
 * A v1 route: the key checked, the handler run, problems answered in Owlery's
 * shape. `manage`: contact books, contacts and domains ("Can manage mail").
 */
export function v1Route<E extends RequestEvent>(opts: { manage: boolean }, handler: (event: E, key: V1Key) => Promise<Response>) {
  return (event: E): Promise<Response> =>
    v1Run(async () => {
      const key = await requireV1Key(await liveV1Auth(), event.locals, opts)
      return handler(event, key)
    })
}

/** One audit record per change through the API: the key's name and what happened, never content. */
export async function v1Audit(key: V1Key, entry: { tool: string; activity: string; ok?: boolean }): Promise<void> {
  const [{ moduleSource }, { emitKernelEvent }, { appKernel }] = await Promise.all([
    import('$lib/kernel/cloudevents'),
    import('$lib/kernel/events'),
    import('$lib/server/boot'),
  ])
  const kernel = await appKernel()
  await emitKernelEvent(kernel.eventSink, {
    type: 'tool.executed',
    principalId: key.userId,
    source: moduleSource('email'),
    payload: { tool: entry.tool, auditClass: 'write', keyName: key.name, ok: entry.ok ?? true, activity: `${entry.activity} (via key ${key.name})` },
  })
}
