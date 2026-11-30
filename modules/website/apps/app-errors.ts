import type { ErrorReport } from '$lib/errors/agent-report'
import { KernelError } from '$lib/kernel/errors'
import { errorReport } from '$lib/server/errors/report'
import { AppUserError } from './contract'

/**
 * The website/apps pages' error sentences (moved here from the core's owner-run.ts with the module,
 * plan/phase-module-releases.md §10): the owner's plain sentence per failure, and the agent report.
 * The owner's click itself runs through the core's `ownerRun` ($lib/server/website/owner-run).
 */

const APP_NAME = 'Check the app name: lowercase letters, digits and dashes, 2 to 31 long.'
const DOMAIN =
  'Check the domain: enter just the host name, like shop.example.com (no https:// and no /).'
const ENV_NAME = 'Check the variable name: CAPITALS, digits and _, like API_KEY.'

/** Per tool, the owner's sentence for each rejected field (keyed by the input's top-level key). */
const FIELD_HINTS: Record<string, Record<string, string>> = {
  'website.app_deploy': {
    name: APP_NAME,
    repo: 'Check the repository: owner/name, like kindred/site.',
    branch: 'Check the branch name.',
    host: DOMAIN,
    hosts:
      'Check the domains: host names separated by commas, like shop.example.com, www.shop.example.com (no https:// and no /).',
    contract: 'Check the build form.',
  },
  'website.app_domain_set': { name: APP_NAME, host: DOMAIN },
  'website.app_env_set': {
    name: APP_NAME,
    key: ENV_NAME,
    value: 'Check the value: 1 to 16384 characters.',
  },
  'substrate.secret_set': { name: ENV_NAME, value: 'Check the secret value.' },
}

/** The first rejected field, named — never "some of what was entered" when the field is known. */
function invalidInputMessage(err: KernelError): string {
  const tool = err.details?.tool
  const issues = err.details?.issues
  const first = Array.isArray(issues) ? (issues[0] as { path?: unknown }) : null
  const key = typeof first?.path === 'string' ? first.path.split('.')[0]! : null
  const hint = typeof tool === 'string' && key ? FIELD_HINTS[tool]?.[key] : undefined
  return hint ?? 'Some of what was entered is not valid. Check it and try again.'
}

/** code ↔ harness ↔ user: a plain sentence for the page; details go to the server log. */
export function plainAppMessage(err: unknown): string {
  if (err instanceof AppUserError) return err.message
  if (err instanceof KernelError) {
    if (err.code === 'permission_denied') return 'Only an admin can do this.'
    if (err.code === 'invalid_input') return invalidInputMessage(err)
    if (err.code === 'approval_required') return 'This is waiting for your approval in the chat.'
  }
  return 'Something went wrong while deploying. Try again; if it keeps happening, ask in the chat.'
}

/**
 * The one error shape for a website/apps failure: `plainAppMessage`'s sentence
 * for the owner plus the agent report (tool, redacted input, code, details).
 */
export function appErrorReport(
  err: unknown,
  ctx: { attempted: string; tool: string; input?: unknown },
): ErrorReport {
  return errorReport(err, { ...ctx, plain: plainAppMessage })
}

export function logAppFailure(tool: string, err: unknown): void {
  const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : ''
  console.error(
    `[website/apps] ${tool} failed: ${err instanceof Error ? err.message : String(err)}${cause}`,
  )
}
