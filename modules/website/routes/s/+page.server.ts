import { installOf } from 'eigen-sdk/official'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { websiteContext } from '../../context'
import { isAdmin } from '../../page-auth'
import { isPubliclyRenderable } from '../../render-gate'
import { defaultWebsiteStore } from '../../store'

/**
 * The website home: published pages for everyone; the signed-in admin owner
 * additionally sees drafts (flagged) so they can open the preview.
 */
export const load = (async ({ locals }) => {
  const userId = locals.user?.id
  const owner = userId ? await isAdmin(userId) : false
  const [pages, companyName] = await Promise.all([
    defaultWebsiteStore().listPages({ kind: 'page' }),
    installOf(websiteContext()).company.name(),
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
