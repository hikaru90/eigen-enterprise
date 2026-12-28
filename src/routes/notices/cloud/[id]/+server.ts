import type { RequestHandler } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { z } from 'zod'
import { cloudNoticeTarget } from '$lib/server/cloud-notices/live'

/**
 * A notice from eigenEnterprise Cloud opens in Cloud (its href). The bell and the push link here, inside the app, so
 * a tap on the phone opens the app first (a push opens only the app's own pages) and the notice's Cloud link is
 * read for the owner and admins only.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
  if (!locals.user) redirect(303, '/login')
  const id = z.uuid().safeParse(params.id)
  if (!id.success) error(404, 'No such notice.')
  const href = await cloudNoticeTarget(locals.user.id, id.data)
  if (!href) error(404, 'No such notice, or it is for the owner and admins only.')
  redirect(303, href)
}
