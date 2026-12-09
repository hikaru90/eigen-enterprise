import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { e2eHarness } from '$lib/server/e2e/harness-mode'
import { moduleTick } from '$lib/server/job-queue/module-ticks'

/**
 * Dev/e2e only: run one Contribute sharing pass now — the same pass the
 * global job-queue tick runs every minute (scrub, sign, send to
 * CONTRIBUTE_HUB_URL) — so the phone-home journey does not wait for the
 * ticker. Passes run one at a time in the process (modules/contribute/share/live.ts),
 * so this never races the ticker. Contribute (an official module) provides its
 * pass as its module tick from start().
 *
 *   POST → { result } the pass's ShareTickResult (null on a hub install)
 */
export const POST: RequestHandler = async () => {
  if (!e2eHarness) return json({ error: 'Contribute sharing harness API only available in dev mode' }, { status: 403 })
  const tick = moduleTick('contribute')
  if (!tick) return json({ error: 'The contribute module is not loaded, so there is no sharing pass to run.' }, { status: 503 })
  return json({ result: await tick() })
}
