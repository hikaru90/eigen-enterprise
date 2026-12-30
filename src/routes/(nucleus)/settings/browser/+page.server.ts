import type { Actions, PageServerLoad } from './$types'
import { fail } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { m } from '$lib/paraglide/messages.js'
import { requireCapability } from '$lib/server/auth/require-capability'
import { errorReport, genericSentence } from '$lib/server/errors/report'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'
import type { SignedInBrowser } from '../../../../lib/core-modules/orchestrator/browser/tools'

/**
 * Settings → Co-workers' browser (owner and admins): where each co-worker is signed in, with sign-out.
 * A client of browser.signed_in_sites and browser.sign_out, run as the person reading it.
 */

/** Overridable in tests. */
export const _browserSettingsDeps: { run: PersonRunner } = { run: personRun }

const guard = async (locals: App.Locals) => (await requireCapability(locals, 'security.manage', m.browser_settings_admins_only())).user

/** `browsers` null: this server has no browser (not run by ee, or an ee from before it). */
export const load: PageServerLoad = async ({ locals }): Promise<{ browsers: SignedInBrowser[] | null }> => {
  const user = await guard(locals)
  try {
    return { browsers: (await _browserSettingsDeps.run<{ browsers: SignedInBrowser[] }>(user, 'browser.signed_in_sites', {})).browsers }
  } catch (err) {
    if (err instanceof KernelError && err.code === 'not_configured') return { browsers: null }
    throw err
  }
}

export const actions: Actions = {
  signOut: async ({ locals, request }) => {
    const user = await guard(locals)
    const form = await request.formData()
    const site = (form.get('site') ?? '').toString()
    const input = { coworker_id: (form.get('coworker_id') ?? '').toString(), ...(site ? { site } : {}) }
    try {
      await _browserSettingsDeps.run(user, 'browser.sign_out', input)
      return { ok: true as const }
    } catch (err) {
      return fail(400, errorReport(err, {
        attempted: "Settings → Co-workers' browser (browser.sign_out)",
        tool: 'browser.sign_out',
        input,
        plain: () => (err instanceof KernelError && err.code === 'run_in_progress' ? m.browser_busy() : genericSentence()),
      }))
    }
  },
}
