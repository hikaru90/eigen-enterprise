import type { CallbackResult, ConnectHubDeps, ConnectHubReply, ConnectHubRequest } from './service'
import { json } from '@sveltejs/kit'
import { connectHubContext } from './context'
import { callback, CONNECT_HUB_ERROR_STATUS, ConnectHubError } from './service'

/**
 * /api/hub/connect/* plumbing (plan/phase-connect-relay.md §3): machine endpoints called by
 * installs without a session, authenticated by their hub signature (the Contribute hub's check,
 * through its port). While connect-hub is off they answer 404 and do nothing else. A refused
 * signature / ConnectHubError → their status; anything else is a logged 500 (the message only: a
 * request body may carry a token, it is never logged).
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

export type ConnectHubRuntime = { active: () => Promise<boolean>; deps: () => Promise<ConnectHubDeps> }

export const liveConnectHubRuntime: ConnectHubRuntime = {
  active: async () => (await import('./live')).connectHubActive(connectHubContext()),
  deps: async () => (await import('./live')).connectHubDeps(connectHubContext()),
}

const notFound = () => json({ error: 'Not found', code: 'not_found' }, { status: 404 })

export async function connectHubRoute(
  runtime: ConnectHubRuntime,
  request: Request,
  url: URL,
  run: (deps: ConnectHubDeps, req: ConnectHubRequest) => Promise<ConnectHubReply>,
): Promise<Response> {
  if (!(await runtime.active())) return notFound()
  try {
    // The raw body, read once: the signature covers exactly these bytes.
    const body = await request.text()
    const out = await run(await runtime.deps(), { method: request.method, path: url.pathname, headers: request.headers, body })
    return json(out.body, { status: out.status, headers: { 'cache-control': 'no-store' } })
  } catch (err) {
    if (err instanceof InstallRefused) return json({ error: err.message, code: err.code }, { status: err.status })
    if (err instanceof ConnectHubError) return json({ error: err.message, code: err.code }, { status: CONNECT_HUB_ERROR_STATUS[err.code] })
    console.error('[connect-hub] request failed', { route: url.pathname, message: err instanceof Error ? err.message : String(err) })
    return json({ error: 'internal error' }, { status: 500 })
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/** The callback's answer to the browser: a 303 to the install, or a plain page saying what went wrong. */
export function callbackResponse(result: CallbackResult): Response {
  if (result.kind === 'redirect') return new Response(null, { status: 303, headers: { location: result.location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign-in did not complete</title></head><body style="font-family:system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1 style="font-size:1.25rem">Sign-in did not complete</h1><p>${escapeHtml(result.message)}</p></body></html>`
  return new Response(html, { status: result.status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
}

export async function connectHubCallbackRoute(runtime: ConnectHubRuntime, provider: string, url: URL): Promise<Response> {
  if (!(await runtime.active())) return notFound()
  try {
    return callbackResponse(await callback(await runtime.deps(), provider, url))
  } catch (err) {
    console.error('[connect-hub] callback failed', { provider, message: err instanceof Error ? err.message : String(err) })
    return callbackResponse({ kind: 'error', status: 500, message: 'The sign-in relay failed. Start Connect again from your eigenEnterprise.' })
  }
}
