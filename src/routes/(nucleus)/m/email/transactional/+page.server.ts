import type { PageServerLoad } from './$types'
import { MARKETING_SOURCES } from '../../../../../lib/core-modules/email/platform/status'
import { loadAnalytics } from '../analytics.server'
import { loadOutbox } from '../outbox.server'

/**
 * Email › Transactional mail (was Company mail at /m/email/company until 2026-11-16, Contribute d7080d17): the
 * automatic mail the company sends — system, assistant, API, template, test and opt-in confirmation mail — its
 * numbers (Owlery's dashboard, 2026-12-10: sent, delivered, opened, clicked, bounced, complained per day, by
 * sender), and what is waiting to go out and was sent. Flow mail to lists is marketing mail (Marketing mail ›
 * Overview and Sent). Owner and admins only (loadOutbox refuses everyone else first).
 */
export const load: PageServerLoad = async ({ locals, url }) => {
  const outbox = await loadOutbox(locals, { excludeSources: MARKETING_SOURCES })
  return { ...outbox, analytics: await loadAnalytics(url, 'transactional') }
}
