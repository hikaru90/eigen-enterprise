/** Outbound webhook tool names (namespace `email`; webhooks/tools.ts). */
export const EMAIL_WEBHOOK_READ_TOOLS = [
  'email.webhook_events',
  'email.webhook_list',
  'email.webhook_get',
  'email.webhook_calls',
  'email.webhook_call_get',
  'email.webhook_secret_reveal',
] as const

/** Every one waits on the approval gate (EMAIL_PLATFORM_WRITE_TOOLS). */
export const EMAIL_WEBHOOK_WRITE_TOOLS = [
  'email.webhook_create',
  'email.webhook_update',
  'email.webhook_set_status',
  'email.webhook_rotate_secret',
  'email.webhook_test',
  'email.webhook_retry',
  'email.webhook_delete',
] as const

export const EMAIL_WEBHOOK_DESTRUCTIVE_TOOLS = ['email.webhook_delete'] as const satisfies readonly (typeof EMAIL_WEBHOOK_WRITE_TOOLS)[number][]
