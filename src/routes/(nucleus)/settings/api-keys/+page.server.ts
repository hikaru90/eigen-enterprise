import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { eq, and } from 'drizzle-orm'
import { getDb } from '$lib/server/db'
import { userApiKey } from '$lib/server/db/schema'

export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) {
    throw redirect(302, '/login')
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
    .where(and(eq(userApiKey.userId, event.locals.user.id), eq(userApiKey.isActive, true)))
    .orderBy(userApiKey.createdAt)

  // The sender domains a mail key can be limited to (Owlery's domain-scoped keys).
  const { emailPlatform } = await import('../../../../lib/core-modules/email/platform/service')
  const mailDomains = (await emailPlatform().store.listDomains()).map((d) => d.name)

  return {
    user: event.locals.user,
    keys,
    mailDomains,
  }
}
