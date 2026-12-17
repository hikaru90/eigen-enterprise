import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { fail, redirect } from '@sveltejs/kit'
import { APIError } from 'better-auth/api'
import { auth } from '$lib/server/auth'
import {
  BackupEmailError,
  getBackupEmail,
  removeBackupEmail,
  setBackupEmail,
  verifyBackupEmail,
  type BackupEmailDeps,
  type BackupEmailView,
} from '$lib/server/auth/backup-email'
import { backupEmailDeps } from '$lib/server/auth/backup-email-live'
import type { InteractionsRun, InteractionsSettingsView } from '$lib/components/interactions/types'
import { roleCan } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { personRun } from '$lib/server/org/person-run'
import { getProfile } from '$lib/server/profile/service'
import { listPushDevicesForUser } from '$lib/server/push/subscription'

/**
 * Settings → Account: the signed-in person's profile (names + picture, the
 * same editor as the profile step), email, their devices with notifications
 * on (read in their own RLS scope: the request's) and sign-out. Sign-in is
 * passwordless (code + passkey), so there is no password to change. The other
 * company-wide sections (company name and logo, members, AI provider,
 * passkeys, API keys, approval mode, backups) are their own pages under the
 * settings sub-navigation — each shown only to whoever may open it.
 */

const getSafeErrorMessage = (error: unknown, fallback: string) => {
  if (error instanceof APIError) return error.message || fallback
  if (error instanceof Error) return error.message || fallback
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const msg = (error as { message?: unknown }).message
    if (typeof msg === 'string' && msg.trim().length > 0) return msg
  }
  return fallback
}

export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) {
    throw redirect(302, '/login')
  }
  const { humanActor } = await import('$lib/server/members')
  const { readMyLanguage } = await import('$lib/server/members/language')
  const { dbLanguageStore } = await import('$lib/server/members/language-db')
  const [p, pushDevices, backup, language, interactions] = await Promise.all([
    getProfile(event.locals.user.id),
    listPushDevicesForUser(event.locals.user.id),
    backupEmailDeps().then((d) => getBackupEmail(d, event.locals.user!.id)),
    humanActor(event.locals.user.id).then((a) => readMyLanguage(a, { store: dbLanguageStore })),
    interactionsSettings(event.locals.user),
  ])
  return {
    language,
    interactions,
    user: event.locals.user,
    profile: {
      firstName: p.firstName,
      lastName: p.lastName,
      name: p.name,
      email: p.email,
      image: p.image,
      complete: p.complete,
    },
    pushDevices,
    backup,
  }
}

/**
 * The interaction ledger's section (plan/phase-crm.md §3.1): the person's own choice
 * (interactions.get_my_participation) and, for owner and admins, the latest backfill run
 * (interactions.backfill_status). Both run as the signed-in person through the registry.
 */
async function interactionsSettings(user: { id: string }): Promise<InteractionsSettingsView> {
  const [{ participation }, admin] = await Promise.all([
    personRun<{ participation: { included: boolean } }>(user, 'interactions.get_my_participation', {}),
    getUserRole(user.id).then((role) => roleCan(role, 'company.manage')),
  ])
  if (!admin) return { included: participation.included, admin: null }
  const { runs } = await personRun<{ runs: InteractionsRun[] }>(user, 'interactions.backfill_status', { limit: 1 })
  return { included: participation.included, admin: { lastRun: runs[0] ?? null } }
}

/** One interaction-ledger click as the signed-in person: their own switch, or (admins) the backfill. */
async function interactionsStep(
  locals: App.Locals,
  action: 'participation' | 'backfill',
  tool: string,
  input: Record<string, unknown>,
  done: (out: Record<string, unknown>) => Record<string, unknown>,
) {
  const attempted = `The interaction ledger on Settings → Account (${tool})`
  if (!locals.user) return fail(401, { interactionsAction: action, ...refusalReport(m.settings_sign_in_again(), { attempted }) })
  try {
    return { interactionsAction: action, ...done(await personRun<Record<string, unknown>>(locals.user, tool, input)) }
  } catch (err) {
    return fail(502, {
      interactionsAction: action,
      ...errorReport(err, { attempted, tool, input, plain: (e) => (e instanceof Error ? e.message : String(e)) }),
    })
  }
}

type BackupAction = 'set' | 'verify' | 'remove'

/**
 * One backup-email step (Contribute 979cad5c) — the same service as
 * members.set_my_backup_email / verify_my_backup_email / remove_my_backup_email.
 * A refused step (wrong code, too soon …) is the person's sentence.
 */
async function backupStep(
  event: Parameters<Actions[string]>[0],
  action: BackupAction,
  run: (d: BackupEmailDeps, userId: string, form: FormData) => Promise<BackupEmailView | null>,
) {
  if (!event.locals.user)
    return fail(401, { backupAction: action, backupError: m.settings_signed_in_required() })
  const form = await event.request.formData()
  try {
    return {
      backupAction: action,
      backup: await run(await backupEmailDeps(), event.locals.user.id, form),
    }
  } catch (err) {
    if (err instanceof BackupEmailError)
      return fail(400, { backupAction: action, backupError: err.message })
    throw err
  }
}

export const actions: Actions = {
  /** Wish 1fa4af6f: the person's own language (null = follow the company's) — the same service as members.set_my_language. */
  setLanguage: async (event) => {
    if (!event.locals.user) return fail(401, { languageError: m.settings_signed_in_required() })
    const raw = (await event.request.formData()).get('locale')?.toString()
    if (raw !== 'en' && raw !== 'de' && raw !== 'company')
      return fail(400, { languageError: m.settings_language_pick() })
    const { humanActor } = await import('$lib/server/members')
    const { setMyLanguage } = await import('$lib/server/members/language')
    const { dbLanguageStore } = await import('$lib/server/members/language-db')
    const language = await setMyLanguage(
      await humanActor(event.locals.user.id),
      { locale: raw === 'company' ? null : raw },
      { store: dbLanguageStore },
    )
    return { language }
  },
  changeEmail: async (event) => {
    if (!event.locals.user) {
      return fail(401, { emailMessage: m.settings_signed_in_required() })
    }

    const formData = await event.request.formData()
    const newEmail = formData.get('newEmail')?.toString().trim().toLowerCase() ?? ''
    if (!newEmail) {
      return fail(400, { emailMessage: m.settings_email_invalid() })
    }

    try {
      await auth.api.changeEmail({
        headers: event.request.headers,
        body: {
          newEmail,
        },
      })
      return {
        emailMessage:
          m.settings_email_change_sent(),
      }
    } catch (error) {
      return fail(400, { emailMessage: getSafeErrorMessage(error, m.settings_email_change_failed()) })
    }
  },
  backupSet: (event) =>
    backupStep(event, 'set', (d, userId, form) =>
      setBackupEmail(d, userId, form.get('email')?.toString() ?? ''),
    ),
  backupVerify: (event) =>
    backupStep(event, 'verify', (d, userId, form) =>
      verifyBackupEmail(d, userId, form.get('code')?.toString() ?? ''),
    ),
  backupRemove: (event) =>
    backupStep(event, 'remove', async (d, userId) => {
      await removeBackupEmail(d, userId)
      return null
    }),
  /** Keep my mailbox, calendar and calls out of the interaction ledger, or let them in (interactions.set_my_participation). */
  setInteractions: async (event) => {
    const raw = (await event.request.formData()).get('included')?.toString()
    if (raw !== 'true' && raw !== 'false') {
      return fail(400, {
        interactionsAction: 'participation' as const,
        ...refusalReport(m.settings_interactions_choose_included(), { attempted: 'The interaction ledger on Settings → Account' }),
      })
    }
    const included = raw === 'true'
    return interactionsStep(event.locals, 'participation', 'interactions.set_my_participation', { included }, (out) => ({
      included,
      removed: typeof out.removed === 'number' ? out.removed : 0,
    }))
  },
  /** Owner and admins: fill the ledger from stored mail (interactions.backfill; the tool refuses everyone else). */
  interactionsBackfill: (event) => interactionsStep(event.locals, 'backfill', 'interactions.backfill', {}, () => ({ started: true })),
}
