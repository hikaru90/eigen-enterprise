import type { Actions, PageServerLoad } from './$types'
import { error, fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { m } from '$lib/paraglide/messages.js'
import { errorReport } from '$lib/server/errors/report'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'
import type { SignedInBrowser } from '../../../../lib/core-modules/orchestrator/browser/tools'

/**
 * A co-worker's browser, live: watch it, take control to sign in, hand it back. A client of
 * browser.signed_in_sites, browser.take_control and browser.hand_back as the person looking; the
 * picture and their input run over /api/browser/<co-worker>.
 */

/** Overridable in tests. */
export const _liveBrowserDeps: { run: PersonRunner } = { run: personRun }

export const load: PageServerLoad = async ({ locals, params, parent }): Promise<{ browser: SignedInBrowser; me: string }> => {
  await parent()
  if (!locals.user) redirect(302, '/login')
  try {
    const { browsers } = await _liveBrowserDeps.run<{ browsers: SignedInBrowser[] }>(locals.user, 'browser.signed_in_sites', { coworker_id: params.coworkerId })
    return { browser: browsers[0]!, me: locals.user.id }
  } catch (err) {
    if (err instanceof KernelError && err.code === 'permission_denied') error(403, m.browser_no_access())
    if (err instanceof KernelError && err.code === 'invalid_input') error(404)
    if (err instanceof KernelError && err.code === 'not_configured') error(503, m.browser_unavailable())
    throw err
  }
}

const plain = (err: unknown): string => {
  const code = err instanceof KernelError ? err.code : null
  if (code === 'run_in_progress') return m.browser_busy()
  if (code === 'not_configured') return m.browser_unavailable()
  if (code === 'permission_denied') return m.browser_no_access()
  return m.browser_page_failed()
}

async function act(user: App.Locals['user'], tool: string, input: Record<string, unknown>) {
  if (!user) redirect(302, '/login')
  try {
    await _liveBrowserDeps.run(user, tool, input)
    return { ok: true as const }
  } catch (err) {
    return fail(400, errorReport(err, { attempted: `A co-worker's browser (${tool})`, tool, input, plain }))
  }
}

export const actions: Actions = {
  take: async ({ locals, params, request }) => {
    const typed = ((await request.formData()).get('url') ?? '').toString().trim()
    // People write "portal.example.com"; the browser opens addresses.
    const url = typed === '' || /^https?:\/\//i.test(typed) ? typed : `https://${typed}`
    return act(locals.user, 'browser.take_control', { coworker_id: params.coworkerId, ...(url ? { url } : {}) })
  },
  handBack: async ({ locals, params }) => act(locals.user, 'browser.hand_back', { coworker_id: params.coworkerId }),
}
