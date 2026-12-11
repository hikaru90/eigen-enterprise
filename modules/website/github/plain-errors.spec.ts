import { describe, expect, it } from 'vitest'
import { plainGitHubApiMessage } from './plain-errors'

/** Moved here from the core's src/lib/server/github/plain-errors.spec.ts (its App half) with website on the SDK. */
const failure = (status: number, githubMessage: string) => ({ status, path: '/x', githubMessage, rateLimited: false, rateLimitReset: null })

describe('plain words for GitHub App failures', () => {
  it('the App wording stays for App callers', () => {
    expect(plainGitHubApiMessage(failure(401, 'Bad credentials'), 'it')).toBe('GitHub refused the app’s credentials. Reconnect GitHub on this page.')
    expect(plainGitHubApiMessage(failure(403, 'nope'), 'kindred/site')).toBe(
      'GitHub did not allow reading kindred/site. Give the GitHub App access to it on GitHub.',
    )
  })
})
