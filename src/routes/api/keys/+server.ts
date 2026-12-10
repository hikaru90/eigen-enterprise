import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { eq, and } from 'drizzle-orm'
import { generateApiKey } from '$lib/server/api-keys/api-key-utils'
import { getDb } from '$lib/server/db'
import { userApiKey } from '$lib/server/db/schema'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { jsonError } from '$lib/server/http/api-error'
import { INVALID, parseMailDomain } from '$lib/server/api-keys/mail-domain'

export const POST: RequestHandler = async (event) => {
  const user = event.locals.user
  if (!user) {
    return jsonError('Unauthorized', 401)
  }

  const body = await event.request.json().catch(() => ({}))
  const mailSend = body.mailSend === undefined ? false : body.mailSend
  if (typeof mailSend !== 'boolean') {
    return jsonError('mailSend must be true or false', 400)
  }
  const mcp = body.mcp === undefined ? true : body.mcp
  if (typeof mcp !== 'boolean') {
    return jsonError('mcp must be true or false', 400)
  }
  // "Can send mail" is the owner's consent; a key must never grant it to another key.
  if (mailSend && event.locals.apiKeyAuth) {
    return jsonError('Only the owner (signed in) can create a key that can send mail', 403)
  }
  // A mail key limited to one sender domain (Owlery's domain-scoped keys); null / absent = any domain.
  const mailDomain = await parseMailDomain(body.mailDomain)
  if (mailDomain === INVALID) {
    return jsonError('mailDomain must be one of your sender domains (Email › Setup › Account) or null', 400)
  }
  if (mailDomain && event.locals.apiKeyAuth) {
    return jsonError('Only the owner (signed in) can limit a key to a sender domain', 403)
  }
  const mailManage = body.mailManage === undefined ? false : body.mailManage
  if (typeof mailManage !== 'boolean') {
    return jsonError('mailManage must be true or false', 400)
  }
  // "Can manage mail" (API v1 contact books, contacts, domains): an admin's own act, never a key's.
  if (mailManage && (event.locals.apiKeyAuth || !(await isUserAdmin(user.id)))) {
    return jsonError('Only the owner or an admin (signed in) can create a key that can manage mail', 403)
  }
  const name =
    typeof body.name === 'string' && body.name.trim().length > 0 ? body.name.trim() : 'default'

  const { raw, prefix, hash } = generateApiKey()

  const db = getDb()
  const [inserted] = await db
    .insert(userApiKey)
    .values({
      userId: user.id,
      name,
      keyPrefix: prefix,
      keyHash: hash,
      mailSend,
      mailManage,
      mcp,
      mailDomain,
    })
    .returning({ id: userApiKey.id })

  return json({ key: raw, prefix, name, id: inserted.id, mailSend, mailManage, mcp, mailDomain }, { status: 201 })
}

export const GET: RequestHandler = async (event) => {
  const user = event.locals.user
  if (!user) {
    return jsonError('Unauthorized', 401)
  }

  const db = getDb()
  const keys = await db
    .select({
      id: userApiKey.id,
      name: userApiKey.name,
      keyPrefix: userApiKey.keyPrefix,
      isActive: userApiKey.isActive,
      mailSend: userApiKey.mailSend,
      mailManage: userApiKey.mailManage,
      mcp: userApiKey.mcp,
      mailDomain: userApiKey.mailDomain,
      lastUsedAt: userApiKey.lastUsedAt,
      createdAt: userApiKey.createdAt,
    })
    .from(userApiKey)
    .where(and(eq(userApiKey.userId, user.id), eq(userApiKey.isActive, true)))
    .orderBy(userApiKey.createdAt)

  return json({ keys })
}
