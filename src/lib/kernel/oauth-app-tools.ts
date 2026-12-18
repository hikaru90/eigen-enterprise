import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'
import { isDirectHuman } from './principals'

/**
 * Settings → Sign-in apps: the company's Google / Microsoft OAuth client that every module signs
 * people in with (host OAuth service, src/lib/server/oauth). Admins paste it here instead of only on
 * the server (`ee secret set os GOOGLE_OAUTH_CLIENT_ID …`); the two sources follow one rule
 * (providers.ts): either alone is used, both must agree. The client secret is sealed at rest and no
 * tool ever returns it; activity names the provider, never a value. Changing it is human-only (the
 * agent reads text an attacker can influence; it never swaps the company's sign-in app on that).
 */
export const KERNEL_OAUTH_APP_TOOL_NAMES = ['settings.oauth_apps_get', 'settings.oauth_app_set', 'settings.oauth_app_clear'] as const

const MODULE_ID = 'kernel'
const PROVIDERS = ['google', 'microsoft'] as const
const LABEL: Record<(typeof PROVIDERS)[number], string> = { google: 'Google', microsoft: 'Microsoft' }

export const oauthAppEntrySchema = z.object({
  provider: z.enum(PROVIDERS),
  label: z.string(),
  configured: z.boolean(),
  /** settings = Settings → Sign-in apps; server = the os workload's env; null = not set up, or conflicting. */
  source: z.enum(['settings', 'server']).nullable(),
  clientId: z.string().nullable(),
  hasSecret: z.boolean(),
  tenant: z.string().nullable(),
  conflict: z.string().nullable(),
  /** The server env names still unset (the alternative to Settings). */
  missing: z.array(z.string()),
  redirectUris: z.array(z.string()),
  scopes: z.array(z.object({ scope: z.string(), usedBy: z.string() })),
  /** How sign-ins go now: own = the company's app, relay = eigenEnterprise's sign-in (the makers' relay), null = not available. */
  via: z.enum(['own', 'relay']).nullable(),
  /** Why the makers' relay is not the way (null when own or relay is used). */
  relayReason: z.string().nullable(),
  /** The technical why behind relayReason (on a hosted instance relayReason is only the plain sentence people see). */
  relayDetail: z.string().nullable(),
})
export type OAuthAppEntryView = z.infer<typeof oauthAppEntrySchema>

export const oauthAppsSchema = z.object({ origin: z.string(), providers: z.array(oauthAppEntrySchema) })
export type OAuthAppsView = z.infer<typeof oauthAppsSchema>

const pastedValue = z.string().min(1).max(4096)

const setInputSchema = z
  .object({
    provider: z.enum(PROVIDERS),
    clientId: pastedValue,
    clientSecret: pastedValue,
    /** Microsoft only (required there): `common` or the directory (tenant) id. */
    tenant: z.string().min(1).max(200).optional(),
  })
  .strict()
type SetInput = z.infer<typeof setInputSchema>

const clearInputSchema = z.object({ provider: z.enum(PROVIDERS) }).strict()
type ClearInput = z.infer<typeof clearInputSchema>

/** Live: $lib/server/oauth/apps over the DB, env and console origin. Errors with `code: 'invalid'` are the caller's input. */
export type OAuthAppsPort = {
  list(): Promise<OAuthAppsView>
  set(input: { provider: SetInput['provider']; clientId: string; clientSecret: string; tenant: string | null }, actor: string): Promise<OAuthAppEntryView>
  clear(provider: ClearInput['provider']): Promise<{ cleared: boolean }>
}

function requirePerson(ctx: ToolContext, tool: string): void {
  if (!isDirectHuman(ctx.principal)) {
    throw new KernelError('permission_denied', `${tool} changes the company’s sign-in app; only a person can do that (an admin does it in Settings → Sign-in apps)`)
  }
}

/** The port's input refusals (OAuthError 'invalid') as invalid_input; anything else stays loud as is. */
async function asKernel<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof Error && (err as Error & { code?: unknown }).code === 'invalid') throw new KernelError('invalid_input', err.message)
    throw err
  }
}

export function createOAuthAppTools(deps: { port: OAuthAppsPort }): ToolDescriptor[] {
  return [
    {
      name: 'settings.oauth_apps_get',
      module: MODULE_ID,
      summary:
        'Read the company’s sign-in apps (the Google and Microsoft OAuth clients every module connects accounts through, Settings → Sign-in apps): per provider whether it is set up, where it comes from (source: settings = pasted in Settings, server = the server env, null = not set up or conflicting), the client ID, whether a secret is stored (never the secret), the Microsoft tenant, a conflict when the server and Settings disagree, the server env names still unset, what to register at the provider: the exact redirect URIs on this instance’s origin and the scopes with the module that uses each, and how sign-ins go now (via: own = the company’s app, relay = eigenEnterprise’s sign-in through the makers’ relay with no setup, null = not available, relayReason says why in plain words, relayDetail the technical cause).',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: oauthAppsSchema,
      permission: { roles: ['admin'] },
      handler: async () => deps.port.list(),
    },
    {
      name: 'settings.oauth_app_set',
      module: MODULE_ID,
      summary:
        'Set the company’s sign-in app for a provider (Settings → Sign-in apps): {provider: google|microsoft, clientId, clientSecret, tenant (Microsoft only, required: common or the directory id)} as copied from the Google Cloud console / Microsoft Entra. Replaces what was stored; the secret is sealed and never shown again. If the server env sets the same provider with different values, sign-ins stop with a conflict until one is removed. Only a person can do this. Returns the provider’s entry as settings.oauth_apps_get shows it.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: SetInput) => fact('activity_settings_oauth_app_set', { provider: LABEL[input.provider] }),
      inputSchema: setInputSchema,
      outputSchema: oauthAppEntrySchema,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.oauth_app_set')
        const v = setInputSchema.parse(input)
        if (v.provider === 'microsoft' && v.tenant === undefined)
          throw new KernelError('invalid_input', 'Microsoft needs a tenant: common (any directory and personal accounts) or your directory (tenant) id')
        if (v.provider === 'google' && v.tenant !== undefined) throw new KernelError('invalid_input', 'Google takes no tenant')
        return asKernel(() =>
          deps.port.set({ provider: v.provider, clientId: v.clientId, clientSecret: v.clientSecret, tenant: v.tenant ?? null }, ctx.principal.id),
        )
      },
    },
    {
      name: 'settings.oauth_app_clear',
      module: MODULE_ID,
      summary:
        'Remove the sign-in app stored in Settings for a provider: {provider: google|microsoft}. Accounts people already connected keep their grants, but their sign-ins and token refreshes fail until the app is set again (in Settings, or on the server env). Only a person can do this. cleared: false when none was stored.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: ClearInput) => fact('activity_settings_oauth_app_clear', { provider: LABEL[input.provider] }),
      inputSchema: clearInputSchema,
      outputSchema: z.object({ cleared: z.boolean() }),
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.oauth_app_clear')
        const { provider } = clearInputSchema.parse(input)
        return deps.port.clear(provider)
      },
    },
  ]
}
