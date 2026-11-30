import type { PageServerLoad } from '$lib/module-kit/types'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { foundingCompanyName } from '$lib/server/overview/sources'
import { isPubliclyRenderable } from '../../render-gate'
import { defaultWebsiteStore } from '../../store'

/**
 * The website home: published pages for everyone; the signed-in admin owner
 * additionally sees drafts (flagged) so they can open the preview.
 */
export const load = (async ({ locals }) => {
  const userId = locals.user?.id
  const owner = userId ? await isUserAdmin(userId) : false
  const [pages, companyName] = await Promise.all([
    defaultWebsiteStore().listPages({ kind: 'page' }),
    foundingCompanyName(),
  ])
  return {
    companyName,
    pages: pages
      .filter((page) => owner || isPubliclyRenderable(page))
      .map((page) => ({
        slug: page.slug,
        title: page.title,
        draft: !isPubliclyRenderable(page),
      })),
  }
}) satisfies PageServerLoad
