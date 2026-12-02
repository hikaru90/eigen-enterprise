import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import type { QuickSearchEntry } from '$lib/kernel/search-tools'
import { getUserRole } from '$lib/server/auth/user-role'
import { personRun } from '$lib/server/org/person-run'

/**
 * The ⌘K spotlight's results as you type (wish b932e322): a client of search.quick, run as
 * the signed-in person, so the CLI and the agent find exactly what the spotlight finds.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
  if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 })
  if (!(await getUserRole(locals.user.id))) {
    return json({ error: 'Only members of this company can search here.' }, { status: 403 })
  }
  const query = url.searchParams.get('q')?.trim() ?? ''
  if (query === '') return json({ error: 'Type something to search for (q).' }, { status: 400 })
  if (query.length > 200)
    return json({ error: 'A search is at most 200 characters.' }, { status: 400 })
  const out = await personRun<{ results: QuickSearchEntry[] }>(
    { id: locals.user.id },
    'search.quick',
    { query },
  )
  return json(out)
}
