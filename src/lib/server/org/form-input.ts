import { accountabilityLines } from '$lib/coworkers/org-tree'
import { field } from './page-actions'

/**
 * What the seat form posts, read into org.set_position's input (Settings → Org
 * chart). The co-workers page reads its own forms (modules/coworkers/server/page-actions.ts,
 * the same rules; fc3c5174: a copy that drops a field is a bug, keep both in step).
 */

/** Reports-to as the forms post it: the multi-select (reports_to_sent + reports_to_user_ids) or a single reports_to_user_id ('' = nobody). */
export function reportsToInput(form: FormData): Record<string, unknown> {
  if (form.has('reports_to_sent')) {
    return {
      reports_to_user_ids: form
        .getAll('reports_to_user_ids')
        .map(String)
        .filter((s) => s.trim() !== ''),
    }
  }
  if (form.has('reports_to_user_id')) return { reports_to_user_id: field(form, 'reports_to_user_id') || null }
  return {}
}

/** A seat as org.set_position takes it; reports-to only when the form shows it (owner and admins). */
export function seatInput(form: FormData): Record<string, unknown> {
  const title = field(form, 'title').trim()
  return {
    user_id: field(form, 'user_id'),
    title: title === '' ? null : title,
    accountabilities: accountabilityLines(field(form, 'accountabilities')),
    ...reportsToInput(form),
  }
}
