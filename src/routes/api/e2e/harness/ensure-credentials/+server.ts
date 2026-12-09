import type { RequestHandler } from './$types'
import { error, json } from '@sveltejs/kit'
import { e2eHarness } from '$lib/server/e2e/harness-mode'
import { ensureHarnessCredentialAccount } from '$lib/server/e2e/harness-auth'

export const POST: RequestHandler = async ({ request }) => {
  if (!e2eHarness) {
    return json({ error: 'Harness credential API only available in dev mode' }, { status: 403 })
  }

  let body: { userId?: string }
  try {
    body = (await request.json()) as { userId?: string }
  } catch {
    error(400, 'Invalid JSON body')
  }

  const userId = body.userId?.trim()
  if (!userId) {
    error(400, 'userId is required')
  }

  const credentials = await ensureHarnessCredentialAccount(userId)
  return json(credentials)
}
