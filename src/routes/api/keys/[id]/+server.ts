import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { eq, and } from 'drizzle-orm'
import { getDb } from '$lib/server/db'
import { userApiKey } from '$lib/server/db/schema'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { jsonError } from '$lib/server/http/api-error'
import { INVALID, parseMailDomain } from '$lib/server/api-keys/mail-domain'

export const DELETE: RequestHandler = async (event) => {
  const user = event.locals.user
  if (!user) {
    return jsonError('Unauthorized', 401)
  }

  const { id } = event.params

  const db = getDb()
  const [existing] = await db
    .select({ id: userApiKey.id })
    .from(userApiKey)
    .where(and(eq(userApiKey.id, id), eq(userApiKey.userId, user.id)))
    .limit(1)

  if (!existing) {
    return jsonError('Not found', 404)
  }

  await db.update(userApiKey).set({ isActive: false }).where(eq(userApiKey.id, id))

  return json({ ok: true })
}

/**
 * Edit a key's scopes: `mailSend` ("Can send mail"), `mailManage` ("Can manage mail": API v1 contact
 * books, contacts, domains, campaigns; admins only), `mcp` ("MCP access") and/or `mailDomain` (the one
 * sender domain a mail key is limited to; null = any). Owner session only.
 */
export const PATCH: RequestHandler = async (event) => {
  const user = event.locals.user
  if (!user) {
    return jsonError('Unauthorized', 401)
  }
  if (event.locals.apiKeyAuth) {
    return jsonError('Only the owner (signed in) can change what a key may do', 403)
  }
  const body: unknown = await event.request.json().catch(() => null)
  const scopes = parseScopePatch(body)
  if (!scopes) {
    return jsonError(
      'Body must be { "mailSend"?: boolean, "mailManage"?: boolean, "mcp"?: boolean, "mailDomain"?: string | null } with at least one',
      400,
    )
  }
  if (scopes.flags.mailManage === true && !(await isUserAdmin(user.id))) {
    return jsonError('Only the owner or an admin can let a key manage mail', 403)
  }
  const patch: ScopeFlags & { mailDomain?: string | null } = { ...scopes.flags }
  if (scopes.hasMailDomain) {
    const mailDomain = await parseMailDomain(scopes.mailDomain)
    if (mailDomain === INVALID) {
      return jsonError('mailDomain must be one of your sender domains (Email › Setup › Account) or null', 400)
    }
    patch.mailDomain = mailDomain
  }

  const { id } = event.params
  const db = getDb()
  const [existing] = await db
    .select({ id: userApiKey.id })
    .from(userApiKey)
    .where(
      and(eq(userApiKey.id, id), eq(userApiKey.userId, user.id), eq(userApiKey.isActive, true)),
    )
    .limit(1)
  if (!existing) {
    return jsonError('Not found', 404)
  }

  await db.update(userApiKey).set(patch).where(eq(userApiKey.id, id))
  return json({ id, ...patch })
}

type ScopeFlags = { mailSend?: boolean; mailManage?: boolean; mcp?: boolean }
const FLAGS = ['mailSend', 'mailManage', 'mcp'] as const

function parseScopePatch(body: unknown): { flags: ScopeFlags; hasMailDomain: boolean; mailDomain: unknown } | null {
  if (typeof body !== 'object' || body === null) return null
  const keys = Object.keys(body)
  if (keys.length === 0 || keys.some((k) => k !== 'mailDomain' && !(FLAGS as readonly string[]).includes(k))) return null
  const flags: ScopeFlags = {}
  for (const k of keys.filter((k): k is (typeof FLAGS)[number] => k !== 'mailDomain')) {
    const v = (body as Record<string, unknown>)[k]
    if (typeof v !== 'boolean') return null
    flags[k] = v
  }
  const hasMailDomain = keys.includes('mailDomain')
  return { flags, hasMailDomain, mailDomain: hasMailDomain ? (body as Record<string, unknown>).mailDomain : undefined }
}
