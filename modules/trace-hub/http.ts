import type { TraceHubDeps, TraceHubReply, TraceHubRequest } from './service'
import { json } from '@sveltejs/kit'
import { traceHubContext } from './context'
import { TRACE_HUB_ERROR_STATUS, TraceHubError } from './service'

/**
 * /api/hub/traces plumbing (plan/traces-phone-home.md T3): machine endpoints called by boxes
 * without a session, authenticated by the install signature the Contribute hub checks (one
 * identity per install, its replay + rate limits included). 404 while the trace-hub module is
 * off. A refused signature / TraceHubError → their status; anything else is a logged 500.
 */

/** The Contribute hub refused the install's signed request (401 / 403 / 429): its status, code and message as is. */
export class InstallRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'InstallRefused'
  }
}

export type TraceHubRuntime = { active: () => Promise<boolean>; deps: () => Promise<TraceHubDeps> }

export const liveTraceHubRuntime: TraceHubRuntime = {
  active: async () => (await import('./live')).traceHubActive(traceHubContext()),
  deps: async () => (await import('./live')).traceHubDeps(traceHubContext()),
}

export async function traceHubRoute(
  runtime: TraceHubRuntime,
  request: Request,
  url: URL,
  run: (deps: TraceHubDeps, req: TraceHubRequest) => Promise<TraceHubReply>,
): Promise<Response> {
  if (!(await runtime.active())) return json({ error: 'Not found', code: 'not_found' }, { status: 404 })
  try {
    // The raw body, read once: the signature covers exactly these bytes.
    const body = await request.text()
    const out = await run(await runtime.deps(), { method: request.method, path: url.pathname, headers: request.headers, body })
    return json(out.body, { status: out.status })
  } catch (err) {
    if (err instanceof InstallRefused) return json({ error: err.message, code: err.code }, { status: err.status })
    if (err instanceof TraceHubError) return json({ error: err.message, code: err.code }, { status: TRACE_HUB_ERROR_STATUS[err.code] })
    console.error('[trace-hub] request failed', err)
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}
