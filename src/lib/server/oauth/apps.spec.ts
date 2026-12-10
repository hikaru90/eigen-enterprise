import { describe, expect, it } from 'vitest'
import { clearOAuthApp, memoryOAuthAppStore, oauthAppEntries, sealedOAuthApps, setOAuthApp, type OAuthAppsAdminDeps } from './apps'
import { appSeal, grantSeal } from './seal'

const NOW = new Date('2026-12-10T12:00:00Z')

function setup(env: Record<string, string | undefined> = {}) {
  const store = memoryOAuthAppStore()
  const deps: OAuthAppsAdminDeps = {
    store,
    seal: () => appSeal('master-key-for-tests'),
    env,
    origin: () => 'https://os.example.com',
    relay: () => null,
    now: () => NOW,
  }
  return { store, deps }
}

describe('Settings → Sign-in apps', () => {
  it('nothing set: both providers listed, not set up, with what to register on this origin', async () => {
    const { deps } = setup()
    const out = await oauthAppEntries(deps)
    expect(out.origin).toBe('https://os.example.com')
    const [google, microsoft] = out.providers
    expect(google).toMatchObject({ provider: 'google', label: 'Google', configured: false, source: null, clientId: null, hasSecret: false, tenant: null, conflict: null })
    expect(google!.missing).toEqual(['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'])
    expect(google!.redirectUris).toEqual(['https://os.example.com/api/oauth/google/callback', 'https://os.example.com/api/calendar/oauth/google/callback'])
    expect(google!.scopes.map((s) => s.scope)).toEqual([
      'openid',
      'email',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/webmasters.readonly',
    ])
    expect(google!.scopes.find((s) => s.scope.endsWith('webmasters.readonly'))!.usedBy).toBe('Search Console')
    expect(microsoft!.redirectUris).toEqual(['https://os.example.com/api/oauth/microsoft/callback', 'https://os.example.com/api/calendar/oauth/microsoft/callback'])
    expect(microsoft!.scopes.map((s) => s.scope)).toEqual(['offline_access', 'User.Read', 'Calendars.ReadWrite'])
  })

  it('set seals the secret (never stored or shown in clear) and the service reads it back opened', async () => {
    const { store, deps } = setup()
    const entry = await setOAuthApp(deps, { provider: 'google', clientId: ' gid.apps.googleusercontent.com ', clientSecret: 'GOCSPX-secret' }, 'u-admin')
    expect(entry).toMatchObject({ configured: true, source: 'settings', clientId: 'gid.apps.googleusercontent.com', hasSecret: true, conflict: null })
    expect(JSON.stringify(entry)).not.toContain('GOCSPX-secret')
    const row = store.rows.get('google')!
    expect(row).toMatchObject({ clientId: 'gid.apps.googleusercontent.com', tenant: null, updatedBy: 'u-admin', updatedAt: NOW })
    expect(row.clientSecretSealed).not.toContain('GOCSPX-secret')
    const apps = sealedOAuthApps(store, deps.seal)
    expect(await apps.read('google')).toEqual({ clientId: 'gid.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret', tenant: null })
    expect(await apps.read('microsoft')).toBeNull()
  })

  it('the sealed secret is bound to its provider and its own key (not the grant key)', async () => {
    const { store, deps } = setup()
    await setOAuthApp(deps, { provider: 'google', clientId: 'gid', clientSecret: 'gs' }, 'u-admin')
    const sealed = store.rows.get('google')!.clientSecretSealed
    expect(() => appSeal('master-key-for-tests').open(sealed, 'microsoft')).toThrow()
    expect(() => grantSeal('master-key-for-tests').open(sealed, 'google', 'refresh')).toThrow()
    expect(() => appSeal('another-master-key').open(sealed, 'google')).toThrow()
  })

  it('set refuses empty or multi-word values and a missing or stray tenant', async () => {
    const { store, deps } = setup()
    await expect(setOAuthApp(deps, { provider: 'google', clientId: '  ', clientSecret: 's' }, 'u')).rejects.toMatchObject({ code: 'invalid' })
    await expect(setOAuthApp(deps, { provider: 'google', clientId: 'a b', clientSecret: 's' }, 'u')).rejects.toMatchObject({ code: 'invalid' })
    await expect(setOAuthApp(deps, { provider: 'microsoft', clientId: 'mid', clientSecret: 's' }, 'u')).rejects.toMatchObject({ code: 'invalid' })
    await expect(setOAuthApp(deps, { provider: 'google', clientId: 'gid', clientSecret: 's', tenant: 'common' }, 'u')).rejects.toMatchObject({ code: 'invalid' })
    expect(store.rows.size).toBe(0)
    const ms = await setOAuthApp(deps, { provider: 'microsoft', clientId: 'mid', clientSecret: 's', tenant: 'common' }, 'u')
    expect(ms).toMatchObject({ configured: true, tenant: 'common' })
  })

  it('server only: source server, the client ID shown, no secret shown', async () => {
    const { deps } = setup({ GOOGLE_OAUTH_CLIENT_ID: 'env-id', GOOGLE_OAUTH_CLIENT_SECRET: 'env-secret' })
    const [google] = (await oauthAppEntries(deps)).providers
    expect(google).toMatchObject({ configured: true, source: 'server', clientId: 'env-id', hasSecret: true, conflict: null })
    expect(JSON.stringify(google)).not.toContain('env-secret')
  })

  it('server and Settings disagree: a conflict naming the provider', async () => {
    const { deps } = setup({ GOOGLE_OAUTH_CLIENT_ID: 'env-id', GOOGLE_OAUTH_CLIENT_SECRET: 'env-secret' })
    const entry = await setOAuthApp(deps, { provider: 'google', clientId: 'other-id', clientSecret: 'other' }, 'u')
    expect(entry).toMatchObject({ configured: false, source: null, conflict: 'Google sign-in is set on the server and in Settings with different values; remove one' })
    const same = await setOAuthApp(deps, { provider: 'google', clientId: 'env-id', clientSecret: 'env-secret' }, 'u')
    expect(same).toMatchObject({ configured: true, conflict: null })
  })

  it('clear removes the stored app; cleared false when there was none', async () => {
    const { store, deps } = setup()
    await setOAuthApp(deps, { provider: 'google', clientId: 'gid', clientSecret: 'gs' }, 'u')
    expect(await clearOAuthApp(deps, 'google')).toEqual({ cleared: true })
    expect(store.rows.size).toBe(0)
    expect(await clearOAuthApp(deps, 'google')).toEqual({ cleared: false })
  })
})
