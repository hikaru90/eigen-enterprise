import { describe, expect, it } from 'vitest'
import { calendarOAuthDeclaration } from '../../../../modules/calendar/sync/oauth'
import { SEARCH_CONSOLE_SCOPE } from '../../../../modules/search-console/types'
import { MODULE_CALLBACK_PATHS, MODULE_SCOPES } from './module-uses'
import { OAUTH_PROVIDERS } from './providers'

/** The list Settings → Sign-in apps shows must be what the modules actually declare. */
describe('module OAuth uses', () => {
  const calendar = calendarOAuthDeclaration(async () => {})
  const declared: Record<string, Array<{ scope: string; usedBy: string }>> = {
    google: [
      ...(calendar.providers.google?.scopes ?? []).map((scope) => ({ scope, usedBy: 'Calendar' })),
      { scope: SEARCH_CONSOLE_SCOPE, usedBy: 'Search Console' },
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
