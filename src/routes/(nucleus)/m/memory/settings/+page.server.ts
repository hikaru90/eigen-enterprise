import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { fail, redirect } from '@sveltejs/kit'
import {
  DELETE_ALL_MEMORIES_CONFIRMATION,
  isDeleteAllMemoriesConfirmation,
} from '$lib/memory/delete-confirmation'
import { roleCan } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { deleteAllMemoriesForUser } from '$lib/server/memory/delete-all-memories'
import {
  countArchivedThoughts,
  deleteArchivedThoughtsForUser,
} from '$lib/server/memory/delete-thought'
import { personRun } from '$lib/server/org/person-run'
import {
  loadNotificationSettings,
  parseNotificationSettingsBody,
  saveNotificationSettings,
} from '$lib/server/settings/notification-settings'

/** /m/memory/settings: Memory's own settings and "Your data" (download, delete). */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  const userId = event.locals.user.id
  const [settings, archivedCount, maintenance] = await Promise.all([
    loadNotificationSettings(userId),
    countArchivedThoughts(userId),
    brainMaintenance(event.locals.user),
  ])
  return { settings, archivedCount, deleteAllConfirmation: DELETE_ALL_MEMORIES_CONFIRMATION, maintenance }
}

/**
 * Company brain maintenance (owner, 2026-12-04: "if we need brain.wiki_rebuild, there should be a
 * button in the settings for admins"): for owner and admins only, how many items failed for good.
 * Each button below runs its registry tool as the signed-in admin (personRun), as the CLI would.
 */
async function brainMaintenance(user: { id: string }): Promise<{ failed: number } | null> {
  if (!roleCan(await getUserRole(user.id), 'company.manage')) return null
  const status = await personRun<{ rows: Array<{ consumers: Record<string, { failed: number }> }> }>(user, 'brain.intake_status', {})
  return { failed: status.rows.reduce((n, r) => n + Object.values(r.consumers).reduce((a, c) => a + c.failed, 0), 0) }
}

type MaintenanceAction = 'retryFailed' | 'resendAll' | 'rebuildWiki' | 'rebuildGraph'
const MAINTENANCE_TOOLS: Record<MaintenanceAction, string> = {
  retryFailed: 'brain.intake_retry',
  resendAll: 'brain.intake_backfill',
  rebuildWiki: 'brain.wiki_rebuild',
  rebuildGraph: 'brain.graph_rebuild',
}

async function maintain<T>(locals: App.Locals, action: MaintenanceAction, done: (result: T) => Record<string, unknown>) {
  const tool = MAINTENANCE_TOOLS[action]
  const attempted = `Company brain maintenance on /m/memory/settings (${tool})`
  if (!locals.user) return fail(401, { maintenanceAction: action, ...refusalReport('Sign in again.', { attempted }) })
  try {
    return { maintenanceAction: action, ...done(await personRun<T>(locals.user, tool, {})) }
  } catch (err) {
    return fail(502, {
      maintenanceAction: action,
      ...errorReport(err, { attempted, tool, input: {}, plain: (e) => (e instanceof Error ? e.message : String(e)) }),
    })
  }
}

export const actions: Actions = {
  retryFailed: ({ locals }) => maintain<{ requeued: number }>(locals, 'retryFailed', (r) => ({ requeued: r.requeued })),
  resendAll: ({ locals }) =>
    maintain<{ modules: Record<string, Record<string, number>> }>(locals, 'resendAll', (r) => ({
      resent: Object.values(r.modules).reduce((n, kinds) => n + Object.values(kinds).reduce((a, c) => a + c, 0), 0),
    })),
  rebuildWiki: ({ locals }) =>
    maintain<{ removedPages: number; requeuedItems: number }>(locals, 'rebuildWiki', (r) => ({ removedPages: r.removedPages, requeuedItems: r.requeuedItems })),
  rebuildGraph: ({ locals }) =>
    maintain<{ contents: number; entities: number }>(locals, 'rebuildGraph', (r) => ({ graphContents: r.contents, graphEntities: r.entities })),

  settings: async (event) => {
    const attempted = 'Saving the notification settings on /m/memory/settings'
    if (!event.locals.user) return fail(401, refusalReport('Sign in again to save.', { attempted }))
    const form = await event.request.formData()
    let input
    try {
      input = parseNotificationSettingsBody({
        timezoneOffsetMinutes: Number(form.get('timezoneOffsetMinutes')),
        eventNotificationsEnabled: form.get('eventNotificationsEnabled') === 'on',
        eventReminderLeadMinutes: Number(form.get('eventReminderLeadMinutes')),
        dailySummaryEnabled: form.get('dailySummaryEnabled') === 'on',
        dailySummaryTimeLocal: String(form.get('dailySummaryTimeLocal') ?? ''),
        taskEmailsEnabled: form.get('taskEmailsEnabled') === 'on',
        taskClosureToastsEnabled: form.get('taskClosureToastsEnabled') === 'on',
        callWaitingAlertsEnabled: form.get('callWaitingAlertsEnabled') === 'on',
        newMailNotificationsEnabled: form.get('newMailNotificationsEnabled') === 'on',
      })
    } catch (e) {
      return fail(
        400,
        errorReport(e, {
          attempted,
          plain: (err) => (err instanceof Error ? err.message : String(err)),
        }),
      )
    }
    const saved = await saveNotificationSettings(event.locals.user.id, input)
    return { saved: true as const, message: saved.message }
  },

  /** Archived thoughts are hidden but stored; this deletes them for good. */
  deleteArchived: async (event) => {
    if (!event.locals.user)
      return fail(401, {
        dataError: refusalReport(m.memory_settings_sign_in_to_delete(), {
          attempted: 'Deleting archived thoughts on /m/memory/settings',
        }),
      })
    const { deleted } = await deleteArchivedThoughtsForUser(event.locals.user.id)
    return { archivedDeleted: deleted }
  },

  /** Everything the person put in Memory, behind a typed confirmation. */
  deleteAll: async (event) => {
    const attempted = 'Deleting everything in Memory on /m/memory/settings'
    if (!event.locals.user)
      return fail(401, { dataError: refusalReport(m.memory_settings_sign_in_to_delete(), { attempted }) })
    const confirmation = String((await event.request.formData()).get('confirmation') ?? '')
    if (!isDeleteAllMemoriesConfirmation(confirmation)) {
      return fail(400, {
        dataError: refusalReport(
          m.memory_settings_type_to_delete_all({ word: DELETE_ALL_MEMORIES_CONFIRMATION }),
          { attempted },
        ),
      })
    }
    return { deletedAll: await deleteAllMemoriesForUser(event.locals.user.id) }
  },
}
