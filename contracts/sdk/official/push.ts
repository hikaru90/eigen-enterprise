import type { OfficialModuleContext } from './module'

/** Push notifications of an official module: to one person's devices, through the core. */
export type PushPayload = {
  title: string
  body: string
  url: string
  tag: string
  /** Appended (calls on the SDK): buttons on the notification and where each opens (Join on a ringing call). */
  actions?: Array<{ action: string; title: string; url: string }>
  /** Appended (calls on the SDK): stays on screen until handled, where the platform allows it. */
  requireInteraction?: boolean
}

/** Appended (calls on the SDK): takes the notification with this tag off the person's devices (a call stopped ringing). */
export type PushClearPayload = { clear: string }

export type PushResult = { sent: number; failed: number; removed: number; errors: string[] }

export type ModulePush = {
  /** null when the person has no device with notifications on. */
  toPerson(personId: string, payload: PushPayload | PushClearPayload): Promise<PushResult | null>
}

// ── calls on the SDK (appended): a person's notification switches that decide whether a push goes out.
export type ModuleNotificationSettings = {
  /** Whether the person wants the "people are waiting in your meeting" alert (notifications.settings_set callWaitingAlertsEnabled). */
  callWaitingAlertsEnabled(personId: string): Promise<boolean>
}

/** What the host adds to a module's context for this service. */
export type WithNotificationSettings = { notificationSettings: ModuleNotificationSettings }

/** The notification settings of this module's context; throws when the host injected none. */
export function notificationSettingsOf(ctx: OfficialModuleContext): ModuleNotificationSettings {
  const s = (ctx as OfficialModuleContext & Partial<WithNotificationSettings>).notificationSettings
  if (!s) throw new Error(`module ${ctx.moduleId}: its context has no notification settings (the core's module host injects ctx.notificationSettings)`)
  return s
}
