import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { e2eHarness } from '$lib/server/e2e/harness-mode'
import { createSpendProbeUser } from '$lib/server/e2e/graph-scale-spend'

export const POST: RequestHandler = async () => {
  if (!e2eHarness) {
    return json({ error: 'Graph-scale spend API only available in dev mode' }, { status: 403 })
  }

  const user = await createSpendProbeUser()
  return json(user)
}
