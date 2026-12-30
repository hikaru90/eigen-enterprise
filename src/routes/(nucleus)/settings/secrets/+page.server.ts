import type { Actions, PageServerLoad } from './$types'
import { fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import type { KeptSecret, SecretPerson } from '$lib/kernel/secret-tools'
import { m } from '$lib/paraglide/messages.js'
import { errorReport, genericSentence } from '$lib/server/errors/report'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'

/**
 * Settings → Passwords and keys: what the person reading it can use. A client of settings.secrets_list,
 * secrets_people and secret_add, _reveal, _update, _share, _delete, run as that person. A value comes back only from
 * ?/reveal, for the person's own click.
 */

/** Overridable in tests. */
export const _secretsDeps: { run: PersonRunner } = { run: personRun }

function signedIn(locals: App.Locals) {
  if (!locals.user) redirect(302, '/login')
  return locals.user
}

export const load: PageServerLoad = async ({ locals }) => {
  const user = signedIn(locals)
  const [{ secrets }, { people }] = await Promise.all([
    _secretsDeps.run<{ secrets: KeptSecret[] }>(user, 'settings.secrets_list', {}),
    _secretsDeps.run<{ people: SecretPerson[] }>(user, 'settings.secrets_people', {}),
  ])
  return { secrets, people }
}

const field = (form: FormData, name: string) => (form.get(name) ?? '').toString()
const details = (form: FormData) => ({
  label: field(form, 'label'),
  username: field(form, 'username'),
  location: field(form, 'location'),
  slug: field(form, 'slug'),
  description: field(form, 'description'),
})

function plain(err: unknown): string {
  const reason = err instanceof KernelError ? err.details?.reason : undefined
  if (reason === 'slug_taken') return m.settings_secrets_slug_taken({ slug: String((err as KernelError).details?.slug) })
  if (reason === 'slug_empty') return m.settings_secrets_slug_empty()
  return genericSentence()
}

/** One form action: the tool it runs, with the input its form gives. */
const action =
  (tool: string, inputOf: (form: FormData) => Record<string, unknown>): Actions[string] =>
  async ({ locals, request }) => {
    const user = signedIn(locals)
    const input = inputOf(await request.formData())
    try {
      const out = await _secretsDeps.run<Record<string, unknown>>(user, tool, input)
      return { ok: true as const, ...(tool === 'settings.secret_reveal' ? { secret: String(out.secret) } : {}) }
    } catch (err) {
      return fail(400, errorReport(err, { attempted: `Settings → Passwords and keys (${tool})`, tool, input, plain }))
    }
  }

export const actions: Actions = {
  add: action('settings.secret_add', (form) => ({ ...details(form), secret: field(form, 'secret') })),
  reveal: action('settings.secret_reveal', (form) => ({ ref: field(form, 'ref') })),
  update: action('settings.secret_update', (form) => ({ ref: field(form, 'ref'), ...details(form) })),
  share: action('settings.secret_share', (form) => ({
    ref: field(form, 'ref'),
    share_with: form.getAll('share_with').map(String),
    stop_sharing_with: form.getAll('stop_sharing_with').map(String),
  })),
  remove: action('settings.secret_delete', (form) => ({ ref: field(form, 'ref') })),
}
