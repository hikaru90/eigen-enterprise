import { wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import type { ToolContext } from './types'
import type { OAuthAppEntryView, OAuthAppsPort } from './oauth-app-tools'
import { describe, expect, it } from 'vitest'
import { createOAuthAppTools, KERNEL_OAUTH_APP_TOOL_NAMES } from './oauth-app-tools'

const admin: ToolContext = { principal: { id: 'u-admin', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r1' }
const agent: ToolContext = { principal: { id: 'orchestrator', kind: 'agent', roles: ['agent'] }, requestId: 'r2' }

const entry = (provider: 'google' | 'microsoft'): OAuthAppEntryView => ({
  provider,
  label: provider === 'google' ? 'Google' : 'Microsoft',
  configured: true,
  source: 'settings',
  clientId: 'cid',
  hasSecret: true,
  tenant: provider === 'microsoft' ? 'common' : null,
  conflict: null,
  missing: [],
  redirectUris: [`https://os.example.com/api/oauth/${provider}/callback`],
  scopes: [],
  via: 'own',
  relayReason: null,
  relayDetail: null,
})

function setup(opts: { setError?: Error } = {}) {
  const sets: unknown[] = []
  const clears: unknown[] = []
  const port: OAuthAppsPort = {
    list: async () => ({ origin: 'https://os.example.com', providers: [entry('google'), entry('microsoft')] }),
    set: async (input, actor) => {
      if (opts.setError) throw opts.setError
      sets.push([input, actor])
      return entry(input.provider)
    },
    clear: async (provider) => {
      clears.push(provider)
      return { cleared: true }
    },
  }
  const tools = createOAuthAppTools({ port })
  const by = Object.fromEntries(tools.map((t) => [t.name, t]))
  return { tools, sets, clears, get: by['settings.oauth_apps_get']!, set: by['settings.oauth_app_set']!, clear: by['settings.oauth_app_clear']! }
}

describe('settings.oauth_app*', () => {
  it('are kernel admin tools; the changes are audited mutations', () => {
    const { tools, get, set, clear } = setup()
    expect(tools.map((t) => t.name)).toEqual([...KERNEL_OAUTH_APP_TOOL_NAMES])
    for (const t of tools) {
      expect(t.module).toBe('kernel')
      expect(t.permission.roles).toEqual(['admin'])
    }
    expect(get.auditClass).toBe('read')
    expect(set.auditClass).toBe('mutate')
    expect(clear.auditClass).toBe('mutate')
  })

  it('get returns the port’s view (never a secret field)', async () => {
    const { get } = setup()
    const out = (await get.handler(admin, {})) as { providers: Array<Record<string, unknown>> }
    expect(out.providers.map((p) => p.provider)).toEqual(['google', 'microsoft'])
    for (const p of out.providers) expect(Object.keys(p)).not.toContain('clientSecret')
    expect(get.outputSchema!.safeParse(out).success).toBe(true)
  })

  it('set passes the values and the person; the activity names the provider, never a value', async () => {
    const { set, sets } = setup()
    const input = { provider: 'microsoft', clientId: 'mid', clientSecret: 's3cr3t', tenant: 'common' }
    expect(await set.handler(admin, input)).toMatchObject({ provider: 'microsoft', hasSecret: true })
    expect(sets).toEqual([[{ provider: 'microsoft', clientId: 'mid', clientSecret: 's3cr3t', tenant: 'common' }, 'u-admin']])
    const activity = wordFact(set.activity!(input as never, undefined as never) as StoredFact, 'en')
    expect(activity).toBe('Set the Microsoft sign-in app')
    expect(activity).not.toMatch(/mid|s3cr3t|common/)
  })

  it('set: Microsoft needs a tenant, Google takes none', async () => {
    const { set, sets } = setup()
    await expect(set.handler(admin, { provider: 'microsoft', clientId: 'mid', clientSecret: 's' })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(set.handler(admin, { provider: 'google', clientId: 'gid', clientSecret: 's', tenant: 'x' })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(set.inputSchema.safeParse({ provider: 'apple', clientId: 'a', clientSecret: 'b' }).success).toBe(false)
    expect(set.inputSchema.safeParse({ provider: 'google', clientId: '', clientSecret: 'b' }).success).toBe(false)
    expect(sets).toEqual([])
  })

  it('set: the port’s input refusals come back as invalid_input', async () => {
    const err = Object.assign(new Error('Google client ID has spaces or line breaks in it: paste only the value'), { code: 'invalid' })
    const { set } = setup({ setError: err })
    await expect(set.handler(admin, { provider: 'google', clientId: 'a b', clientSecret: 's' })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('set and clear are for a person only: the agent is refused before anything changes', async () => {
    const { set, clear, sets, clears } = setup()
    await expect(set.handler(agent, { provider: 'google', clientId: 'gid', clientSecret: 's' })).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(clear.handler(agent, { provider: 'google' })).rejects.toMatchObject({ code: 'permission_denied' })
    const viaBrain: ToolContext = { principal: { ...admin.principal, via: 'orchestrator' } as ToolContext['principal'], requestId: 'r3' }
    await expect(clear.handler(viaBrain, { provider: 'google' })).rejects.toMatchObject({ code: 'permission_denied' })
    expect(sets).toEqual([])
    expect(clears).toEqual([])
  })

  it('clear removes the stored app; the activity names the provider', async () => {
    const { clear, clears } = setup()
    expect(await clear.handler(admin, { provider: 'google' })).toEqual({ cleared: true })
    expect(clears).toEqual(['google'])
    expect(wordFact(clear.activity!({ provider: 'google' } as never, undefined as never) as StoredFact, 'en')).toBe('Removed the Google sign-in app')
    expect(clear.summary).toMatch(/fail until the app is set again/)
  })
})
