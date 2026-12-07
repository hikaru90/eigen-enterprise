import type { Actions, PageServerLoad } from './$types'
import { fail } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { m } from '$lib/paraglide/messages.js'
import type { SecurityView } from '$lib/security/types'
import { requireCapability } from '$lib/server/auth/require-capability'
import { errorReport, GENERIC_SENTENCE } from '$lib/server/errors/report'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * Settings → Security (owner and admins): the read-only checks of this company's own install. A
 * client of security.status / check_now / accept / undo_accept, run as the person reading it.
 */

/** Overridable in tests. */
export const _securityDeps: { run: PersonRunner } = { run: personRun }

const guard = async (locals: App.Locals) => (await requireCapability(locals, 'security.manage', m.security_admins_only())).user

export const load: PageServerLoad = async ({ locals }): Promise<{ security: SecurityView }> => {
  const user = await guard(locals)
  return { security: await _securityDeps.run<SecurityView>(user, 'security.status', {}) }
}

/** The change, or the failure as the one error shape; `checkId` says at which finding it belongs. */
async function act(user: { id: string }, tool: string, input: Record<string, unknown>, checkId: string | null) {
  try {
    await _securityDeps.run<SecurityView>(user, tool, input)
    return { ok: true as const, checkId }
  } catch (err) {
    const code = err instanceof KernelError ? err.code : null
    return fail(code === 'invalid_input' ? 400 : code === 'run_in_progress' ? 409 : 500, {
      checkId,
      ...errorReport(err, {
        attempted: `Settings → Security (${tool})`,
        tool,
        input,
        plain: () => (code === 'run_in_progress' ? m.security_already_running() : code === 'invalid_input' ? m.security_accept_gone() : GENERIC_SENTENCE),
      }),
    })
  }
}

const field = (form: FormData, name: string) => (form.get(name) ?? '').toString().trim()

export const actions: Actions = {
  check: async ({ locals }) => act(await guard(locals), 'security.check_now', {}, null),
  accept: async ({ locals, request }) => {
    const user = await guard(locals)
    const form = await request.formData()
    const checkId = field(form, 'check_id')
    const note = field(form, 'note')
    if (!note) {
      return fail(400, { checkId, error: m.security_accept_note_missing(), agent: null })
    }
    return act(user, 'security.accept', { check_id: checkId, note }, checkId)
  },
  undoAccept: async ({ locals, request }) => {
    const user = await guard(locals)
    const checkId = field(await request.formData(), 'check_id')
    return act(user, 'security.undo_accept', { check_id: checkId }, checkId)
  },
}
