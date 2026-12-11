import { pageHost, toolErrorCode, type GitHubApiFailure, type PageErrorReport } from 'eigen-sdk/official'
import type { GitHubApiFailureOf } from '../live'

/**
 * code ↔ harness ↔ user for the GitHub App flow (moved here from the core's
 * src/lib/server/github/plain-errors.ts with website on the SDK): the owner (and the agent relaying
 * to them) gets a plain sentence, never GitHub's raw API error. The original error stays attached
 * as `cause` for logs and the audit trail. A GitHub API failure is read structurally through
 * ctx.github.app (`apiFailureOf`): the host's error class is not shared with the module bundle.
 */
export class GitHubUserError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'GitHubUserError'
  }
}

function hhmmUtc(d: Date): string {
  return `${d.toISOString().slice(11, 16)} UTC`
}

/** Plain words for a GitHub API failure, by HTTP status (structured, not text-matched). */
export function plainGitHubApiMessage(err: GitHubApiFailure, what: string): string {
  if (err.rateLimited && err.rateLimitReset) {
    return `GitHub's limit for lookups is used up until ${hhmmUtc(err.rateLimitReset)}. Try again then, or connect GitHub so lookups use the app.`
  }
  if (err.status === 401) return 'GitHub refused the app’s credentials. Reconnect GitHub on this page.'
  if (err.status === 403) return `GitHub did not allow reading ${what}. Give the GitHub App access to it on GitHub.`
  if (err.status === 404) return `GitHub could not find ${what}.`
  if (err.status >= 500) return 'GitHub is not answering right now. Try again in a minute.'
  return `GitHub could not read ${what} right now. Try again in a minute.`
}

/** Wraps a GitHub API failure into a GitHubUserError; everything else is rethrown untouched. */
export function asUserError(failureOf: GitHubApiFailureOf, err: unknown, what: string): never {
  const failure = failureOf(err)
  if (failure) throw new GitHubUserError(plainGitHubApiMessage(failure, what), { cause: err })
  throw err
}

/** The message a UI shows for a failed GitHub action. */
export function plainMessage(failureOf: GitHubApiFailureOf, err: unknown): string {
  if (err instanceof GitHubUserError) return err.message
  const failure = failureOf(err)
  if (failure) return plainGitHubApiMessage(failure, 'that')
  const code = toolErrorCode(err)
  if (code === 'permission_denied') return 'Only an admin can do this.'
  if (code === 'invalid_input') return 'Some of what was entered is not valid. Check it and try again.'
  if (code === 'approval_required') return 'This is waiting for your approval in the chat.'
  return 'Something went wrong while talking to GitHub. Try again; if it keeps happening, ask in the chat.'
}

/** The one error shape for a GitHub failure: `plainMessage`'s sentence plus the agent report. */
export function githubErrorReport(
  failureOf: GitHubApiFailureOf,
  err: unknown,
  ctx: { attempted: string; tool?: string; input?: unknown },
): PageErrorReport {
  return pageHost().errorReport(err, {
    ...ctx,
    plain: (e) => plainMessage(failureOf, e),
    ...(failureOf(err)
      ? {
          nextSteps: [
            'GitHub refused or failed the call; `details.status` / `details.kind` says how. Check the GitHub App installation or token access for the repo before changing code.',
          ],
        }
      : {}),
  })
}
