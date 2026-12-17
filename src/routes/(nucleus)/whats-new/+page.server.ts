import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { whatsNew } from '$lib/kernel/whats-new-tools'

/**
 * What's new (owner, 2026-12-17): what changed in each eigenEnterprise release, in plain words,
 * for everyone — where the bell's "eigenEnterprise was updated" item leads. The same read as
 * kernel.whats_new (src/lib/changelog.ts).
 */
export const load: PageServerLoad = async (event) => {
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  return { whatsNew: whatsNew(20) }
}
