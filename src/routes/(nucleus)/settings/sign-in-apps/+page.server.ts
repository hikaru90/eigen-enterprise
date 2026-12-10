import { randomUUID } from 'node:crypto'
import { error, fail } from '@sveltejs/kit'
import { env } from '$env/dynamic/private'
import type { Actions, PageServerLoad } from './$types'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext } from '$lib/kernel/types'
import { requireCapability } from '$lib/server/auth/require-capability'
import { kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { errorReport } from '$lib/server/errors/report'

/**
 * Settings → Sign-in apps (owner and admins): the company's Google and Microsoft OAuth apps that
 * modules (Calendar sync, SEO / Search Console) use for "Connect with Google / Microsoft". A client
 * of the settings.oauth_app* registry tools, run as the signed-in member, so the CLI, MCP and the
 * agent do exactly what this page does.
 */

type OAuthProvider = 'google' | 'microsoft'
type OAuthAppEntry = {
  provider: OAuthProvider
  label: string
  configured: boolean
  source: 'settings' | 'server' | null
  clientId: string | null
  hasSecret: boolean
  tenant: string | null
  conflict: string | null
  missing: string[]
  redirectUris: string[]
  scopes: Array<{ scope: string; usedBy: string }>
  via: 'own' | 'relay' | null
  relayReason: string | null
}
type OAuthApps = { origin: string; providers: OAuthAppEntry[] }

/** Overridable in tests. On hosted (managed) boxes, eigenEnterprise Cloud manages sign-in apps. */
export const _signInAppsDeps = {
  isHosted: (): boolean => Boolean(env.EE_FLEET_LOCAL_TOKEN),
}

async function member(locals: App.Locals): Promise<ToolContext> {
  if (_signInAppsDeps.isHosted()) error(404, 'Sign-in apps are managed by eigenEnterprise on hosted instances.')
  const { user, role } = await requireCapability(locals, 'company.manage', "Only the owner or an admin can set up the company's sign-in apps.")
  if (!role) error(403, "Only the owner or an admin can set up the company's sign-in apps.")
  return { principal: { id: user.id, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() }
}

async function run<T>(ctx: ToolContext, tool: string, input: Record<string, unknown>): Promise<T> {
  return (await (await appKernel()).registry.execute(tool, input, ctx)) as T
}

export const load: PageServerLoad = async ({ locals }) => {
  const ctx = await member(locals)
  return { apps: await run<OAuthApps>(ctx, 'settings.oauth_apps_get', {}) }
}

const field = (form: FormData, name: string): string => {
  const v = form.get(name)
  return typeof v === 'string' ? v.trim() : ''
}

/** A refusal (KernelError: its message says what to fix) is shown on the page; anything else is a crash. */
async function act(action: 'save' | 'clear', tool: string, input: Record<string, unknown>, shown: Record<string, unknown>, ctx: ToolContext) {
  try {
    return { action, provider: input.provider, ok: true as const, result: await run<unknown>(ctx, tool, input) }
  } catch (err) {
    if (!(err instanceof KernelError)) throw err
    return fail(400, {
      action,
      provider: input.provider,
      ...errorReport(err, {
        attempted: `Settings → Sign-in apps (${tool})`,
        tool,
        input: shown,
        plain: () => err.message,
        nextSteps: ['Check the client ID, the client secret and (Microsoft) the tenant against the app registration.'],
      }),
    })
  }
}

export const actions: Actions = {
  save: async ({ locals, request }) => {
    const ctx = await member(locals)
    const form = await request.formData()
    const provider = field(form, 'provider')
    const tenant = field(form, 'tenant')
    const input: Record<string, unknown> = {
      provider,
      clientId: field(form, 'clientId'),
      clientSecret: field(form, 'clientSecret'),
      ...(provider === 'microsoft' ? { tenant } : {}),
    }
    // The secret never goes into an error report.
    const shown = { ...input, clientSecret: '[redacted]' }
    return act('save', 'settings.oauth_app_set', input, shown, ctx)
  },
  clear: async ({ locals, request }) => {
    const ctx = await member(locals)
    const input = { provider: field(await request.formData(), 'provider') }
    return act('clear', 'settings.oauth_app_clear', input, input, ctx)
  },
}
