import type { PageServerLoad } from './$types'
import { requireAdmin } from '../../access.server'
import { loadAnalytics } from '../../analytics.server'

/**
 * Email › Marketing mail › Overview (Owlery's dashboard, 2026-12-10): what the flows' mail did — sent,
 * delivered, opened, clicked, bounced, complained per day, the rates, by sender. Owner and admins only, like Sent.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals)
  return { analytics: await loadAnalytics(url, 'marketing') }
}
