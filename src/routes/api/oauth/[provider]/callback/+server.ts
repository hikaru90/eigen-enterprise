import type { RequestHandler } from './$types'
import { redirect } from '@sveltejs/kit'
import { oauthCallbackLocation } from '$lib/server/oauth/callback'

/**
 * The generic OAuth callback of the host service (plan/phase-seo-modules.md S5): Google / Microsoft
 * send the person back here after a module's sign-in. The state names the module, the person and
 * where to return; the code becomes the module's sealed grant.
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
  redirect(303, await oauthCallbackLocation({ provider: params.provider, url, signedInAs: locals.user?.id ?? null }))
}
