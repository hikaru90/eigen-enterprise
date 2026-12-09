import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { e2eHarness } from '$lib/server/e2e/harness-mode'
import { moduleTick } from '$lib/server/job-queue/module-ticks'

/**
 * Dev/e2e only: run one traces export pass now — the pass the global job-queue tick runs
 * (plan/traces-phone-home.md §3) — on a clock `ahead_ms` in the future, so the journey does not
 * wait out the settle time (SETTLE_MS) or the build interval (BUILD_EVERY_MS). Passes run one at a
 * time in the process (modules/traces/live.ts).
 *
 *   POST { ahead_ms } → { result } the pass's TraceTickResult (null on a hub install)
 */
export const POST: RequestHandler = async ({ request }) => {
  if (!e2eHarness) return json({ error: 'Traces harness API only available in dev mode' }, { status: 403 })
  const body = (await request.json().catch(() => null)) as { ahead_ms?: unknown } | null
  const ahead = body?.ahead_ms
  if (typeof ahead !== 'number' || !Number.isInteger(ahead) || ahead < 0 || ahead > 24 * 60 * 60_000) {
    return json({ error: 'ahead_ms: an integer number of milliseconds, 0 to one day' }, { status: 400 })
  }
  // The traces module (an official module) provides its pass as its module tick from start().
  const tick = moduleTick('traces')
  if (!tick) return json({ error: 'The traces module is not loaded, so there is no export pass to run.' }, { status: 503 })
  return json({ result: await tick(() => new Date(Date.now() + ahead)) })
}
