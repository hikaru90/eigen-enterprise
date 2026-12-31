import type { Actions, PageServerLoad } from './$types'
import { fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import type { OpenedSkill, SkillItem, SkillVersionItem } from '$lib/kernel/skill-tools'
import { m } from '$lib/paraglide/messages.js'
import { isAdminRole, type MemberRole } from '$lib/server/auth/roles'
import { errorReport, genericSentence } from '$lib/server/errors/report'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'
import type { SkillImportProblem } from '$lib/server/skills/import'
import { showUnseen } from '$lib/skills/skill'

/**
 * Settings → Skills: how the assistant and the AI co-workers do certain kinds of work. A client of
 * skills.list, open, versions, create, import, update, restore, set_enabled, share and delete, run as the
 * person reading it. `?skill=<id>` opens one with its whole text, `&version=<n>` an earlier text of it.
 */

/** Overridable in tests. */
export const _skillsDeps: { run: PersonRunner; role(userId: string): Promise<MemberRole | null> } = {
  run: personRun,
  role: async (userId) => (await import('$lib/server/auth/user-role')).getUserRole(userId),
}

function signedIn(locals: App.Locals) {
  if (!locals.user) redirect(302, '/login')
  return locals.user
}

/** A skill as its reader sees it: whole, its files too, and nothing in it invisible. `earlier`: the text shown is this old one. */
export type _WholeSkill = {
  item: SkillItem
  instructions: string
  files: { path: string; text: string }[]
  raw: string
  versions: SkillVersionItem[]
  earlier: SkillVersionItem | null
}

async function wholeSkill(user: { id: string }, skillId: string, version: number | null): Promise<_WholeSkill | null> {
  const read = async (file?: string) => {
    let text = ''
    for (let from: number | null = 0; from !== null; ) {
      const part: OpenedSkill = await _skillsDeps.run<OpenedSkill>(user, 'skills.open', { skill_id: skillId, from, ...(file === undefined ? {} : { file }), ...(version === null ? {} : { version }) })
      text += part.text
      from = part.next
      if (from === null) return { text, part }
    }
    throw new Error('skills.open: no text')
  }
  try {
    const { text, part } = await read()
    const files = await Promise.all(part.files.map(async (f) => ({ path: showUnseen(f.path), text: showUnseen((await read(f.path)).text) })))
    const versions = part.details.version > 1 ? (await _skillsDeps.run<{ versions: SkillVersionItem[] }>(user, 'skills.versions', { skill_id: skillId })).versions : []
    return { item: part.details, instructions: showUnseen(text), files, raw: text, versions, earlier: versions.find((v) => v.version === version) ?? null }
  } catch (err) {
    // An old link: deleted, or taken back by its author. The page says so.
    if (err instanceof KernelError && (err.details?.reason === 'not_found' || err.code === 'invalid_input')) return null
    throw err
  }
}

export const load: PageServerLoad = async ({ locals, url }) => {
  const user = signedIn(locals)
  const asked = url.searchParams.get('skill')
  const version = Number(url.searchParams.get('version')) || null
  const [{ skills }, role, opened] = await Promise.all([
    _skillsDeps.run<{ skills: SkillItem[] }>(user, 'skills.list', {}),
    _skillsDeps.role(user.id),
    asked ? wholeSkill(user, asked, version) : null,
  ])
  return { skills, admin: role !== null && isAdminRole(role), opened, gone: asked !== null && opened === null }
}

const field = (form: FormData, name: string) => (form.get(name) ?? '').toString()
const given = (form: FormData, name: string) => field(form, name).trim() || undefined
const words = (form: FormData) => ({
  name: field(form, 'name'),
  when_to_use: field(form, 'when_to_use'),
  instructions: field(form, 'instructions'),
  always_use: form.has('always_use'),
})

const IMPORT_SENTENCE: Record<SkillImportProblem, () => string> = {
  header: () => m.settings_skills_err_header(),
  not_there: () => m.settings_skills_err_not_there(),
  refused: () => m.settings_skills_err_refused(),
  no_skill: () => m.settings_skills_err_no_skill(),
  many: () => m.settings_skills_err_many(),
  web_page: () => m.settings_skills_err_web_page(),
  too_large: () => m.settings_skills_err_too_large(),
  other: () => m.settings_skills_err_other(),
}

function plain(err: unknown): string {
  const details = err instanceof KernelError ? err.details : undefined
  if (details?.reason === 'unreadable') return IMPORT_SENTENCE[details.problem as SkillImportProblem]()
  if (details?.reason === 'incomplete') return m.settings_skills_incomplete()
  if (details?.reason === 'changed') return m.settings_skills_err_changed()
  if (details?.reason === 'off') return m.settings_skills_err_off()
  if (details?.reason === 'not_found' || details?.reason === 'not_yours' || details?.reason === 'no_version') return m.settings_skills_gone()
  return genericSentence()
}

/** One form action: the tool it runs, with the input its form gives. */
const action =
  (tool: string, inputOf: (form: FormData) => Record<string, unknown>): Actions[string] =>
  async ({ locals, request }) => {
    const user = signedIn(locals)
    const input = inputOf(await request.formData())
    try {
      const out = await _skillsDeps.run<{ id?: string; leftOut?: { path: string }[] }>(user, tool, input)
      return { ok: true as const, id: out.id ?? null, leftOut: (out.leftOut ?? []).map((f) => f.path) }
    } catch (err) {
      const incomplete = err instanceof KernelError && err.details?.reason === 'incomplete'
      return fail(400, { incomplete, ...errorReport(err, { attempted: `Settings → Skills (${tool})`, tool, input, plain }) })
    }
  }

/** A link is one address; anything else is the text itself. */
const source = (typed: string) => (/^https?:\/\/\S+$/i.test(typed) ? { url: typed } : { text: typed })

export const actions: Actions = {
  create: action('skills.create', words),
  import: action('skills.import', (form) => ({ ...source(field(form, 'source').trim()), name: given(form, 'name'), when_to_use: given(form, 'when_to_use') })),
  update: action('skills.update', (form) => ({ skill_id: field(form, 'skill_id'), ...words(form) })),
  restore: action('skills.restore', (form) => ({ skill_id: field(form, 'skill_id'), version: Number(field(form, 'version')) })),
  enable: action('skills.set_enabled', (form) => ({ skill_id: field(form, 'skill_id'), enabled: field(form, 'enabled') === 'true', read_version: given(form, 'read_version') })),
  share: action('skills.share', (form) => ({ skill_id: field(form, 'skill_id'), audience: field(form, 'audience'), read_version: given(form, 'read_version') })),
  remove: action('skills.delete', (form) => ({ skill_id: field(form, 'skill_id') })),
}
