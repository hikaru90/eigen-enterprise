import type { DiagnoseResult } from '../../../../../../apps/tools'
import { json } from '@sveltejs/kit'
import type { RequestHandler } from '$lib/module-kit/types'
import { requireAdmin } from '$lib/server/auth/require-admin'
import { ownerRun } from '$lib/server/website/owner-run'
import { appErrorReport, logAppFailure } from '../../../../../../apps/app-errors'

/** POST { deployId }: "Ask AI what went wrong" — website.app_diagnose (LLM gateway, JSON schema). */
export const POST: RequestHandler = async (event) => {
  const user = await requireAdmin(event.locals.user)
  const body = (await event.request.json().catch(() => ({}))) as { deployId?: unknown }
  try {
    const out = await ownerRun<DiagnoseResult>(user, 'website.app_diagnose', {
      name: event.params.name,
      deployId: body.deployId,
    })
    return json(out)
  } catch (err) {
    logAppFailure('website.app_diagnose', err)
    return json(
      appErrorReport(err, {
        attempted: `Asking the AI what went wrong with the deploy of ${event.params.name}`,
        tool: 'website.app_diagnose',
        input: { name: event.params.name, deployId: body.deployId },
      }),
      { status: 400 },
    )
  }
}
