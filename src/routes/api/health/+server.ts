import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { officialModulesState } from '$lib/module-host/mount-table'
import { appSql } from '$lib/server/db'

/**
 * Health gate for ee (plan/phase-substrate.md §3.4): a new release only takes
 * traffic once this answers 200, and the old one runs until then. Healthy = the process serves,
 * reaches Postgres AND has loaded the official modules: pages need Messages' and others' ports, so
 * a release switched live before that answered 500 for its first seconds. A module that did not
 * load is logged by the loader and does not hold the release back (the others keep running).
 */
export const GET: RequestHandler = async () => {
  try {
    await appSql`SELECT 1 AS ok`
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return json({ ok: false, error: `database: ${message}` }, { status: 503 })
  }
  const modules = officialModulesState()
  if (modules.state === 'loading') return json({ ok: false, error: 'the modules are still loading' }, { status: 503 })
  if (modules.state === 'failed') {
    const message = modules.error instanceof Error ? modules.error.message : String(modules.error)
    return json({ ok: false, error: `boot: ${message}` }, { status: 503 })
  }
  return json({ ok: true })
}
