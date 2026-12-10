/** Mail analytics and queue tool names (namespace `email`; analytics/tools.ts). */
export const EMAIL_ANALYTICS_READ_TOOLS = [
  'email.analytics_time_series',
  'email.analytics_senders',
  'email.analytics_reputation',
  'email.queue_status',
] as const

/** Every one waits on the approval gate (EMAIL_PLATFORM_WRITE_TOOLS). */
export const EMAIL_ANALYTICS_WRITE_TOOLS = ['email.queue_pause', 'email.queue_resume', 'email.queue_retry_failed'] as const
