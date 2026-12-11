import type { ContractSuggestion } from '../../../../../apps/suggest'
import { json } from '@sveltejs/kit'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { requireAdmin } from '../../../../../page-auth'
import { pageHost, pageRefusal as refusalReport, toolErrorCode } from 'eigen-sdk/official'
import { ownerRun } from '../../../../../live'
import { logAppFailure } from '../../../../../apps/app-errors'
import { AppUserError } from '../../../../../apps/contract'

/**
 * POST /m/website/apps/suggest {name, repo?, branch?}: "Let AI fill this out"
 * for the build form. Owner/admin only; runs website.app_suggest_contract as
 * the signed-in owner. Failures come back as one plain sentence.
 */

const FALLBACK_MESSAGE =
  "The AI couldn't fill this in right now. Try again, or fill the form in yourself."

function plainSuggestMessage(err: unknown): string {
  if (err instanceof AppUserError) return err.message
  const code = toolErrorCode(err)
  if (code === 'permission_denied') return 'Only an admin can do this.'
  if (code === 'invalid_input') return 'Pick the repo and a valid app name first.'
  return FALLBACK_MESSAGE
}

export const POST: RequestHandler = async (event) => {
  const user = await requireAdmin(event.locals.user)
  let input: unknown
  try {
    input = await event.request.json()
  } catch {
    return json(
      refusalReport('Pick the repo and a valid app name first.', {
        attempted: 'Letting the AI fill in the build form',
        cause: 'The request body was not JSON.',
        nextSteps: [
          'The page posted a body that is not JSON: fix the caller in app-build-form.svelte.',
        ],
      }),
      { status: 400 },
    )
  }
  try {
    const suggestion = await ownerRun<ContractSuggestion>(
      user,
      'website.app_suggest_contract',
      input,
    )
    return json({ suggestion })
  } catch (err) {
    logAppFailure('website.app_suggest_contract', err)
    return json(
      pageHost().errorReport(err, {
        attempted: 'Letting the AI fill in the build form',
        tool: 'website.app_suggest_contract',
        input,
        plain: plainSuggestMessage,
      }),
      { status: 400 },
    )
  }
}
