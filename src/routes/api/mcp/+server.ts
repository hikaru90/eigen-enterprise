import { appKernel } from '$lib/server/boot'
import type { RequestHandler } from './$types'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { json } from '@sveltejs/kit'
import { runWithTrace } from '$lib/server/activity/trace-context'
import { canUseMcp } from '$lib/server/api-keys/mcp-scope'
import { getUserRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { createMcpServer } from '$lib/server/mcp/server'

async function handleMcp(event: Parameters<RequestHandler>[0]): Promise<Response> {
  const user = event.locals.user
  if (!user) {
    return json({ error: 'Unauthorized' }, { status: 401 })
  }
  // A key needs the "MCP access" scope; a mail-only key (an app's) stops here.
  if (event.locals.apiKeyAuth && !(await canUseMcp(event.locals.apiKeyAuth.id))) {
    return json({ error: 'forbidden', message: 'this key may not use MCP' }, { status: 403 })
  }

  // The caller's own rights, read now: an admin-only tool is neither listed nor run for a member.
  const role = await getUserRole(user.id)
  if (role === null) {
    return json({ error: 'forbidden', message: 'this account is no member of the company' }, { status: 403 })
  }

  // enableJsonResponse: use Promise-based JSON responses instead of SSE streaming.
  // This fits the stateless-per-request SvelteKit model — no persistent stream to manage.
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })

  const server = createMcpServer(
    { userId: user.id, authenticatedApiKey: event.locals.apiKeyAuth },
    await appKernel(),
    kernelRolesFor(role),
  )
  await server.connect(transport)

  // Don't close the server — the transport stream lifecycle manages cleanup.
  // Closing early tears down the server before responses are written.
  return runWithTrace(crypto.randomUUID(), () => transport.handleRequest(event.request))
}

export const GET: RequestHandler = (event) => handleMcp(event)
export const POST: RequestHandler = (event) => handleMcp(event)
export const DELETE: RequestHandler = (event) => handleMcp(event)
