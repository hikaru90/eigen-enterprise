import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { eq, and } from 'drizzle-orm'
import { getDb } from '$lib/server/db'
import { userApiKey } from '$lib/server/db/schema'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { jsonError } from '$lib/server/http/api-error'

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
 * Edit a key's scopes: `mailSend` ("Can send mail"), `mailManage` ("Can manage
 * mail": API v1 contact books, contacts, domains; admins only) and/or `mcp`
 * ("MCP access"). Owner session only.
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
  const patch = parseScopePatch(body)
  if (!patch) {
    return jsonError('Body must be { "mailSend"?: boolean, "mailManage"?: boolean, "mcp"?: boolean } with at least one', 400)
  }
  if (patch.mailManage === true && !(await isUserAdmin(user.id))) {
    return jsonError('Only the owner or an admin can let a key manage mail', 403)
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

type ScopePatch = { mailSend?: boolean; mailManage?: boolean; mcp?: boolean }
const SCOPES = ['mailSend', 'mailManage', 'mcp'] as const

function parseScopePatch(body: unknown): ScopePatch | null {
  if (typeof body !== 'object' || body === null) return null
  const keys = Object.keys(body)
  if (keys.length === 0 || keys.some((k) => !(SCOPES as readonly string[]).includes(k))) return null
  const patch: ScopePatch = {}
  for (const k of keys as Array<(typeof SCOPES)[number]>) {
    const v = (body as Record<string, unknown>)[k]
    if (typeof v !== 'boolean') return null
    patch[k] = v
  }
  return patch
}
