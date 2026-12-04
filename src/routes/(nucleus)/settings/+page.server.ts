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
  const [p, pushDevices, backup, language] = await Promise.all([
    getProfile(event.locals.user.id),
    listPushDevicesForUser(event.locals.user.id),
    backupEmailDeps().then((d) => getBackupEmail(d, event.locals.user!.id)),
    humanActor(event.locals.user.id).then((a) => readMyLanguage(a, { store: dbLanguageStore })),
  ])
  return {
    language,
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
    return fail(401, { backupAction: action, backupError: 'You must be signed in.' })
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
    if (!event.locals.user) return fail(401, { languageError: 'You must be signed in.' })
    const raw = (await event.request.formData()).get('locale')?.toString()
    if (raw !== 'en' && raw !== 'de' && raw !== 'company')
      return fail(400, { languageError: 'Pick a language.' })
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
      return fail(401, { emailMessage: 'You must be signed in.' })
    }

    const formData = await event.request.formData()
    const newEmail = formData.get('newEmail')?.toString().trim().toLowerCase() ?? ''
    if (!newEmail) {
      return fail(400, { emailMessage: 'Please provide a valid email.' })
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
          'If your account requires email confirmation, check your inbox; otherwise your email was updated.',
      }
    } catch (error) {
      return fail(400, { emailMessage: getSafeErrorMessage(error, 'Unable to change email.') })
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
}
