import { fail } from '@sveltejs/kit'
import { pageActions, pageHost, toolErrorCode, toolErrorDetails } from 'eigen-sdk/official'
import { isCoworkerError } from '../published/errors'
import type { CoworkerView, OrgChartEntry } from '../published/ports'

/**
 * The co-workers page's side of its form actions and reads (plan/phase-ai-coworkers.md C5), on the SDK:
 * every read and change is a registry call as the signed-in person with their real kernel roles
 * (`pageActions().runAsPerson`: an owner's or admin's click approves its own waiting request, a member's stays
 * waiting), and one answer shape — done, waiting for an approval, or refused/failed with the one error
 * shape. The same rules as the core's org chart pages (src/lib/server/org/*), which keep their own
 * copy for Settings → Org chart and a seat's profile.
 */

export type PersonRunner = <T>(user: { id: string }, tool: string, input: unknown) => Promise<T>

export class NotAMemberError extends Error {
  constructor(userId: string) {
    super(`No member ${userId}: the org chart and co-workers are read and changed by a member of the company.`)
    this.name = 'NotAMemberError'
  }
}

export const personRun: PersonRunner = async <T>(user: { id: string }, tool: string, input: unknown): Promise<T> => {
  if (!(await pageHost().member(user.id))) throw new NotAMemberError(user.id)
  return (await pageActions().runAsPerson(user.id, tool, input)) as T
}

/** The tool is waiting for an owner's or admin's approval. */
export const isWaitingForApproval = (err: unknown): boolean => toolErrorCode(err) === 'approval_required'

/** One seat as the org chart shows it: org.chart plus the co-worker's model (coworkers.list). */
export type OrgPerson = OrgChartEntry & { modelLabel: string | null }

/** Everyone's seat for the org chart: org.chart, with each co-worker's model from coworkers.list. */
export async function loadOrgPeople(run: PersonRunner, user: { id: string }): Promise<OrgPerson[]> {
  const [chart, list] = await Promise.all([
    run<{ people: OrgChartEntry[] }>(user, 'org.chart', {}),
    run<{ coworkers: CoworkerView[] }>(user, 'coworkers.list', {}),
  ])
  const modelOf = new Map(list.coworkers.map((c) => [c.id, c.modelLabel]))
  return chart.people.map((p) => ({
    ...p,
    image: p.image ?? null,
    reportsToUserIds: p.reportsToUserIds ?? (p.reportsToUserId ? [p.reportsToUserId] : []),
    accountableHumans: p.accountableHumans ?? (p.accountableHuman ? [p.accountableHuman] : []),
    modelLabel: p.kind === 'coworker' ? (modelOf.get(p.id) ?? null) : null,
  }))
}

/** A form field as text ('' when missing). */
export const field = (form: FormData, key: string): string => form.get(key)?.toString() ?? ''

/** Accountabilities as the form posts them: one per line, blank lines dropped. */
const accountabilityLines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')

/** Reports-to as the forms post it: the multi-select (reports_to_sent + reports_to_user_ids) or a single reports_to_user_id ('' = nobody). */
function reportsToInput(form: FormData): Record<string, unknown> {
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

/** The role card fields as coworkers.create / coworkers.update take them; an empty field is left out (the template's or the current value stays). */
export function cardInput(form: FormData, mode: 'create' | 'update'): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of ['name', 'title', 'lens', 'model_id'] as const) {
    const v = field(form, key).trim()
    if (v !== '') out[key] = v
  }
  if (form.has('accountabilities')) out.accountabilities = accountabilityLines(field(form, 'accountabilities'))
  Object.assign(out, reportsToInput(form))
  const preset = field(form, 'avatar_preset').trim()
  const sha = field(form, 'avatar_sha256').trim()
  if (preset !== '') {
    out.avatar_preset = preset
  } else if (sha !== '') {
    out.avatar_sha256 = sha
  } else if (mode === 'update' && form.has('avatar_sent')) {
    out.avatar_preset = null
    out.avatar_sha256 = null
  }
  const cap = field(form, 'daily_cap_usd').trim()
  if (cap !== '') out.daily_cap_usd = Number(cap)
  return out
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

/** The form's names for the tools' input keys (a refused field is named the way the form shows it). */
const FIELD_LABELS: Record<string, string> = {
  name: 'the name',
  title: 'the title',
  lens: 'the lens',
  accountabilities: 'the accountabilities (1 to 8, one per line)',
  model_id: 'the model',
  reports_to_user_id: 'who it reports to',
  reports_to_user_ids: 'who it reports to',
  avatar_preset: 'the avatar preset',
  avatar_sha256: 'the uploaded avatar',
  daily_cap_usd: 'the daily cap (dollars above 0, at most 1000)',
  template_id: 'the template',
  user_id: 'who this is for',
  weekdays: 'the days (pick at least one)',
  time: 'the time (HH:MM)',
  time_zone: 'the time zone',
  instruction: 'what to post (1 to 2000 characters)',
  conversation_id: 'where it posts',
  rhythm_id: 'which rhythm',
}

/** The service's own sentence for a refusal (who may, cycles, the pool, …); a field the schema refused, by name. */
function plain(err: unknown): string {
  if (isCoworkerError(err)) return err.message
  if (err instanceof NotAMemberError) return 'You are not a member of this company.'
  const code = toolErrorCode(err)
  if (code !== null) {
    if (code === 'permission_denied') return 'Only the owner or an admin can do this.'
    if (code === 'invalid_input') {
      const issues = toolErrorDetails(err)?.issues
      const first = Array.isArray(issues) ? (issues[0] as { path?: unknown } | undefined) : undefined
      const name = typeof first?.path === 'string' && first.path !== '' ? first.path.split('.')[0] : null
      return name
        ? `Check ${FIELD_LABELS[name] ?? `the field “${name}”`}: it is not valid as entered.`
        : 'Some of what was entered is not valid. Check it and try again.'
    }
    return (err as Error).message
  }
  return 'Something went wrong. Try again; if it keeps happening, copy the agent instructions and give them to your agent.'
}

function status(err: unknown): number {
  if (isCoworkerError(err)) return err.code === 'forbidden' ? 403 : err.code === 'not_found' ? 404 : 400
  if (err instanceof NotAMemberError) return 403
  const code = toolErrorCode(err)
  if (code !== null) return code === 'permission_denied' ? 403 : code === 'invalid_input' ? 400 : 500
  return 500
}

export async function runAction<A extends string>(
  action: A,
  ctx: { attempted: string; tool: string; input: unknown; userId?: string; log: string },
  run: () => Promise<unknown>,
) {
  const id = ctx.userId === undefined ? {} : { userId: ctx.userId }
  try {
    await run()
    return { action, ok: true as const, ...id }
  } catch (err) {
    if (isWaitingForApproval(err)) return { action, waiting: true as const, ...id }
    const code = status(err)
    if (code === 500) console.error(`[${ctx.log}] ${ctx.tool} failed`, err)
    return fail(code, {
      action,
      ...id,
      ...pageHost().errorReport(err, {
        attempted: ctx.attempted,
        tool: ctx.tool,
        input: ctx.input,
        plain,
        nextSteps: [
          isCoworkerError(err)
            ? `The co-workers service (modules/coworkers/server/service.ts) refused this with CoworkerError "${err.code}"; the sentence says why. Its rules (who may change what, no reporting cycles, pool models only) are intended.`
            : `The ${ctx.tool} tool failed (modules/coworkers/tools.ts → modules/coworkers/server/service.ts).`,
        ],
      }),
    })
  }
}
