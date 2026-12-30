import type { Actions, PageServerLoad } from './$types'
import { fail, redirect } from '@sveltejs/kit'
import type { KeptSecret } from '$lib/kernel/secret-tools'
import { errorReport, genericSentence } from '$lib/server/errors/report'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * Settings → Passwords and keys: what is kept for the person reading it. A client of
 * settings.secrets_list, secret_add and secret_delete, run as that person. No value ever comes back.
 */

/** Overridable in tests. */
export const _secretsDeps: { run: PersonRunner } = { run: personRun }

function signedIn(locals: App.Locals) {
  if (!locals.user) redirect(302, '/login')
  return locals.user
}

export const load: PageServerLoad = async ({ locals }) =>
  _secretsDeps.run<{ secrets: KeptSecret[] }>(signedIn(locals), 'settings.secrets_list', {})

export const actions: Actions = {
  add: async ({ locals, request }) => {
    const user = signedIn(locals)
    const form = await request.formData()
    const input = { label: (form.get('label') ?? '').toString(), secret: (form.get('secret') ?? '').toString() }
    try {
      await _secretsDeps.run(user, 'settings.secret_add', input)
      return { ok: true as const }
    } catch (err) {
      return fail(400, errorReport(err, {
        attempted: 'Settings → Passwords and keys (settings.secret_add)',
        tool: 'settings.secret_add',
        input,
        plain: genericSentence,
      }))
    }
  },
  remove: async ({ locals, request }) => {
    const user = signedIn(locals)
    const input = { ref: ((await request.formData()).get('ref') ?? '').toString() }
    try {
      await _secretsDeps.run(user, 'settings.secret_delete', input)
      return { ok: true as const }
    } catch (err) {
      return fail(400, errorReport(err, {
        attempted: 'Settings → Passwords and keys (settings.secret_delete)',
        tool: 'settings.secret_delete',
        input,
        plain: genericSentence,
      }))
    }
  },
}
