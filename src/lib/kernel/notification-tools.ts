import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'

/**
 * A person's notification devices (bug 87f5b9f8): which of their devices have
 * notifications on, and a test notification to all of them or one — the same
 * effect as Settings → Account → Notifications, so the agent can answer "why
 * don't I get notifications on my phone?" with facts and a test. Always the
 * calling person's own devices: there is no input naming someone else.
 *
 * The output schema names no endpoint and no keys (an endpoint is a capability
 * URL), so the registry strips them should a port let one slip.
 */

export const KERNEL_NOTIFICATION_TOOL_NAMES = [
  'notifications.devices',
  'notifications.test',
  'notifications.settings_get',
  'notifications.settings_set',
  'notifications.inbox',
  'notifications.mark_read',
] as const

const deviceSchema = z.object({
  id: z.string(),
  endpointHash: z.string(),
  service: z.string(),
  userAgent: z.string().nullable(),
  since: z.string(),
  lastSeen: z.string(),
})
export type NotificationDevice = z.infer<typeof deviceSchema>

const testResultSchema = z.object({ sent: z.number(), failed: z.number(), removed: z.number() })
export type TestNotificationResult = z.infer<typeof testResultSchema>

/** A person's own notification settings (Settings → Notifications, /m/memory/settings). */
const settingsSchema = z.object({
  timezoneOffsetMinutes: z.number(),
  eventNotificationsEnabled: z.boolean(),
  eventReminderLeadMinutes: z.number(),
  dailySummaryEnabled: z.boolean(),
  dailySummaryTimeLocal: z.string(),
  taskEmailsEnabled: z.boolean(),
  taskClosureToastsEnabled: z.boolean(),
  callWaitingAlertsEnabled: z.boolean(),
  newMailNotificationsEnabled: z.boolean(),
})
export type NotificationSettings = z.infer<typeof settingsSchema>

const settingsSetInput = z
  .object({
    timezoneOffsetMinutes: z.number().int(),
    eventNotificationsEnabled: z.boolean(),
    eventReminderLeadMinutes: z.number().int().min(1),
    dailySummaryEnabled: z.boolean(),
    dailySummaryTimeLocal: z.string().regex(/^\d{1,2}:\d{2}$/),
    taskEmailsEnabled: z.boolean().optional().describe('Mails about tasks given to you and tasks you gave out that were completed. Left out: unchanged.'),
    taskClosureToastsEnabled: z.boolean().optional().describe('A toast in the app when a colleague closes a task (with an Applaud button). Left out: unchanged.'),
    callWaitingAlertsEnabled: z
      .boolean()
      .optional()
      .describe('A short jingle in the app and a notification on your devices when people or guests are already in a scheduled call you are invited to and you are not (once per call). Left out: unchanged.'),
    newMailNotificationsEnabled: z
      .boolean()
      .optional()
      .describe('A notification (bell + your devices) for each new mail arriving in the inbox of a mailbox you own or are assigned to. Left out: unchanged.'),
  })
  .strict()

export type NotificationSettingsChange = z.infer<typeof settingsSetInput>

/** One item of a person's inbox (src/lib/server/notifications/inbox.ts). */
const inboxItemSchema = z.object({
  key: z.string(),
  kind: z.enum(['question', 'task', 'task_update', 'coworker', 'recap', 'calendar_invite', 'mail', 'module', 'update']),
  title: z.string(),
  detail: z.string(),
  href: z.string(),
  at: z.string(),
  unread: z.boolean(),
})
/** A mention of the person in Messages: a channel message or thread reply that @named them (additive, 0205). */
const mentionItemSchema = inboxItemSchema.extend({ kind: z.literal('mention') })
/** A due reminder of the person's (additive: its own list, unread again at each new occurrence). */
const reminderItemSchema = inboxItemSchema.extend({ kind: z.literal('reminder') })
/** A newer platform release: ready to install, for the owner and admins; or, on a hosted server, the planned update, for everyone (additive: its own list). */
const releaseItemSchema = inboxItemSchema.extend({ kind: z.literal('release') })
/** A hung slot ee's watchdog restarted, for the owner (additive: its own list). */
const serverItemSchema = inboxItemSchema.extend({ kind: z.literal('server') })
/** A critical security finding, for the owner and admins (additive: its own list). */
const securityItemSchema = inboxItemSchema.extend({ kind: z.literal('security') })
/** On the operator's own server: a notice from eigenEnterprise Cloud about the fleet, for the owner and admins (additive: its own list). */
const cloudItemSchema = inboxItemSchema.extend({
  kind: z.literal('cloud'),
  urgent: z.boolean().describe('Something broke (Cloud’s tone problem).'),
})
const inboxSchema = z.object({
  items: z.array(inboxItemSchema),
  mentions: z.array(mentionItemSchema),
  reminders: z.array(reminderItemSchema),
  releases: z.array(releaseItemSchema),
  serverAlerts: z.array(serverItemSchema),
  securityAlerts: z.array(securityItemSchema),
  cloudNotices: z.array(cloudItemSchema),
  unread: z.number(),
})
export type InboxView = z.infer<typeof inboxSchema>
const markedInboxSchema = inboxSchema.extend({
  gone: z.array(z.string()).describe('Keys not in your inbox (any more): nothing was marked for them.'),
})
export type MarkedInboxView = z.infer<typeof markedInboxSchema>
const markReadInput = z
  .object({ keys: z.array(z.string().min(1)).min(1).max(200).describe('Item keys from notifications.inbox.') })
  .strict()

export type NotificationsPort = {
  /** The person's inbox: what needs them, newest first, each read or unread. */
  inbox(userId: string): Promise<InboxView>
  /** Marks items of their own inbox read; names the keys no longer in it (`gone`), fails loud on what is no inbox key. */
  markRead(userId: string, keys: string[]): Promise<MarkedInboxView>
  loadSettings(userId: string): Promise<NotificationSettings>
  /** Saves exactly as the settings pages do (the same parse and save); fails loud on a bad value. */
  saveSettings(userId: string, input: NotificationSettingsChange): Promise<NotificationSettings & { message: string }>
  devices(userId: string): Promise<NotificationDevice[]>
  /** Fails loud when nothing could be delivered (no device, or every push service refused). */
  sendTest(userId: string, deviceId?: string): Promise<TestNotificationResult>
}

function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') {
    throw new Error('Notification devices belong to a person; this call runs as no person')
  }
  return ctx.principal.id
}

export function createNotificationTools(deps: { port: NotificationsPort }): ToolDescriptor[] {
  return [
    {
      name: 'notifications.devices',
      module: 'kernel',
      summary:
        'The devices on which you (the person this call acts for) have notifications turned on: push service, browser/user agent, since when, last seen. A phone not listed gets no notifications: open the installed app on it and turn notifications on there (iPhone/iPad: only the home-screen app gets them).',
      auditClass: 'read',
      inputSchema: z.object({}),
      outputSchema: z.object({ devices: z.array(deviceSchema) }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => ({ devices: await deps.port.devices(personOf(ctx)) }),
    },
    {
      name: 'notifications.test',
      module: 'kernel',
      summary:
        'Send a test notification to your own devices — all of them, or one by its id from notifications.devices. Reports how many devices got it; fails when none could.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: { deviceId?: string }) =>
        input.deviceId ? fact('activity_notifications_test_device') : fact('activity_notifications_test'),
      inputSchema: z.object({ deviceId: z.string().min(1).optional() }),
      outputSchema: testResultSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const { deviceId } = input as { deviceId?: string }
        return deps.port.sendTest(personOf(ctx), deviceId)
      },
    },
    {
      name: 'notifications.settings_get',
      module: 'kernel',
      summary:
        'Your own notification settings: time zone offset (minutes), event reminders on/off and how many minutes before, the daily summary on/off and its local time (HH:MM), whether you get mails about tasks (taskEmailsEnabled), and whether you see a toast when a colleague closes a task (taskClosureToastsEnabled).',
      auditClass: 'read',
      inputSchema: z.object({}),
      outputSchema: settingsSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => deps.port.loadSettings(personOf(ctx)),
    },
    {
      name: 'notifications.settings_set',
      module: 'kernel',
      summary:
        'Save your own notification settings (all fields, as notifications.settings_get returns them; taskEmailsEnabled / taskClosureToastsEnabled / callWaitingAlertsEnabled left out stay as they are): the same save as Settings → Notifications. The time zone snaps to the nearest offered offset; the reminder lead is at least 1 minute.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_notifications_settings_set'),
      inputSchema: settingsSetInput,
      outputSchema: settingsSchema.extend({ message: z.string() }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => deps.port.saveSettings(personOf(ctx), settingsSetInput.parse(input)),
    },
    {
      name: 'notifications.inbox',
      module: 'kernel',
      summary:
        'Your inbox (the bell in the top bar): what needs you, newest first — in `items`, team questions asked of you that you have not answered (kind question), tasks given to you (task), news on tasks you gave out (task_update), your AI co-workers\' finished results (coworker) and your newest daily recap (recap: its text in detail; recap.settings_get / recap.settings_set switch it), and calendar invitations received by mail, their new times and cancellations (calendar_invite: href opens the mail, where it is accepted or dismissed), and new unread mail in the Inbox of your mailboxes from the last 3 days (mail: sender as title, subject as detail, href opens the mail; it leaves once the mail is read; notifications.settings_set newMailNotificationsEnabled switches it and the push off); notices from modules, e.g. being added to a call (module: title and detail as the module wrote them, href opens it; shown for 14 days); and, for everyone, that this server was just updated to a new eigenEnterprise release (update: what changed in detail, one change per line; href /whats-new; shown for 14 days; kernel.whats_new reads the full changelog); in a separate list `mentions`, the channel messages and thread replies that @mentioned you (kind mention, href opens the conversation or thread); in `reminders`, your due reminders (kind reminder; unread again at each new occurrence); in `releases`, a newer eigenEnterprise release (kind release): for the owner and admins one that is ready to install (href /settings/updates), or, on a server its hosting provider updates, for everyone the update that installs by itself and roughly when (detail); it leaves once the server runs it or the plan is withdrawn; in `cloudNotices`, only on the server of the company that runs eigenEnterprise Cloud and only for its owner and admins, Cloud’s notices about its customers’ servers (kind cloud: a new company, an update, a checkout, a submitted module, something breaking — urgent true; href opens it in Cloud; shown for 14 days); each with where to open it (href) and whether you have read it, plus the unread count. An item leaves when its source is done (question answered, task done, result acknowledged); mark it read with notifications.mark_read.',
      auditClass: 'read',
      inputSchema: z.object({}),
      outputSchema: inboxSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => deps.port.inbox(personOf(ctx)),
    },
    {
      name: 'notifications.mark_read',
      module: 'kernel',
      summary: 'Mark items of your own inbox read (keys from notifications.inbox): they stay until done but no longer count as unread. Returns the inbox, and in `gone` the keys that are not in it any more (answered or done meanwhile).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: { keys: string[] }) => (input.keys.length === 1 ? fact('activity_notifications_mark_read_one') : fact('activity_notifications_mark_read', { count: input.keys.length })),
      inputSchema: markReadInput,
      outputSchema: markedInboxSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => deps.port.markRead(personOf(ctx), markReadInput.parse(input).keys),
    },
  ]
}
