import { describe, expect, it } from 'vitest'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { MODULE_CALLBACK_PATHS, MODULE_SCOPES } from './module-uses'
import { OAUTH_PROVIDERS } from './providers'

/**
 * The scopes search-console (hikaru90/ee-mod-search-console, pinned in modules.lock.json) declares
 * through ctx.oauth.client when its verified bundle binds its context, as the loader does.
 */
async function searchConsoleScopes(): Promise<string[]> {
  const declared: string[] = []
  const unused = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : () => { throw new Error('not called here') }) })
  const ctx = {
    moduleId: 'search-console',
    oauth: {
      client: (_id: string, d: { providers: { google?: { scopes: string[] } } }) => {
        declared.push(...(d.providers.google?.scopes ?? []))
        return unused
      },
    },
    secrets: unused,
    // SEO binds Clef at load (suggest_subpages, keyword_plan); this spec asks nothing.
    decisions: unused,
    data: unused,
  }
  await (await loadOfficialDefinition('search-console')).tools(ctx)
  if (declared.length === 0) throw new Error('search-console declared no Google scope through ctx.oauth.client')
  return declared
}

type KeptDeclaration = { providers: Partial<Record<'google' | 'microsoft', { scopes: readonly string[]; callbackPath: string }>> }

/**
 * What calendar (hikaru90/ee-mod-calendar, pinned in modules.lock.json) declares through
 * ctx.oauthKept.client (it keeps its registered callback URLs) when its verified bundle binds its
 * context, as the loader does.
 */
async function calendarDeclaration(): Promise<KeptDeclaration> {
  let declared: KeptDeclaration | null = null
  const unused = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : () => { throw new Error('not called here') }) })
  const ctx = {
    moduleId: 'calendar',
    oauthKept: {
      client: (_id: string, d: KeptDeclaration) => {
        declared = d
        return unused
      },
    },
    secrets: unused,
    data: unused,
  }
  await (await loadOfficialDefinition('calendar')).tools(ctx)
  if (!declared) throw new Error('calendar declared no OAuth client through ctx.oauthKept.client')
  return declared
}

/** The list Settings → Sign-in apps shows must be what the modules actually declare. */
describe('module OAuth uses', async () => {
  const calendar = await calendarDeclaration()
  const searchConsole = await searchConsoleScopes()
  const declared: Record<string, Array<{ scope: string; usedBy: string }>> = {
    google: [
      ...(calendar.providers.google?.scopes ?? []).map((scope) => ({ scope, usedBy: 'Calendar' })),
      ...searchConsole.map((scope) => ({ scope, usedBy: 'Search Console' })),
    ],
    microsoft: (calendar.providers.microsoft?.scopes ?? []).map((scope) => ({ scope, usedBy: 'Calendar' })),
  }

  it('lists exactly the scopes Calendar and Search Console declare', () => {
    for (const p of OAUTH_PROVIDERS) {
      const sort = (xs: readonly { scope: string; usedBy: string }[]) => [...xs].sort((a, b) => (a.scope + a.usedBy).localeCompare(b.scope + b.usedBy))
      expect(sort(MODULE_SCOPES[p])).toEqual(sort(declared[p]))
    }
  })

  it('lists the callback paths Calendar keeps', () => {
    for (const p of OAUTH_PROVIDERS) expect(MODULE_CALLBACK_PATHS[p]).toEqual([calendar.providers[p]?.callbackPath])
  })
})
