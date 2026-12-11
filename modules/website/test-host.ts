import { type OfficialModuleContext, type ToolContext, type ToolDescriptor } from 'eigen-sdk/official'
import { bindTestPageActions, bindTestPageHost, officialTestContext, TestToolError, type OfficialTestContextOptions } from 'eigen-sdk/official/test-kernel'
import { bindWebsiteContext } from './context'
import { WEBSITE_MODULE_ID } from './manifest'

/**
 * The website's spec host (test only): the SDK test kernel plus what the website's pages and tools
 * reach through the module context. `tools` stand in for the registry: a page's click
 * (pageActions().runAsClick) and a registry call run the named tool's handler with its parsed input,
 * as the owner (an admin human, at their own keyboard). The kernel's own permission and approval
 * pipeline is the core's (and its own specs'); here the owner's click is their approval, as it is live.
 */
export type WebsiteTestHost = {
  ctx: OfficialModuleContext
  /** Every tool call made, in order. */
  calls: Array<{ tool: string; input: unknown; principalId: string }>
}

export function bindWebsiteTestHost(
  o: {
    tools?: ToolDescriptor[]
    /** The signed-in user ids that are owner/admin (default: every id). */
    admins?: (userId: string) => boolean
    /** Further context services (ctx.server, ctx.hosting, ctx.github, …) the spec gives. */
    services?: Record<string, unknown>
  } & Partial<Omit<OfficialTestContextOptions, 'moduleId' | 'registry'>> = {},
): WebsiteTestHost {
  const calls: WebsiteTestHost['calls'] = []
  const run = async (tool: string, input: unknown, ctx: ToolContext): Promise<unknown> => {
    const t = (o.tools ?? []).find((x) => x.name === tool)
    if (!t) throw new Error(`website test host: no tool ${tool}`)
    calls.push({ tool, input, principalId: ctx.principal.id })
    // The input against its schema, refused as the core's registry refuses it (invalid_input, details { tool, issues }).
    const parsed = t.inputSchema.safeParse(input)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
      throw new TestToolError('invalid_input', `invalid input for tool ${tool}: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`, { tool, issues })
    }
    return t.handler(ctx, parsed.data)
  }
  const owner = (userId: string): ToolContext => ({
    principal: { id: userId, kind: 'human', roles: ['admin'] },
    requestId: 'test-request',
  })
  const { tools: _tools, admins, services, ...rest } = o
  const ctx = {
    ...officialTestContext({ moduleId: WEBSITE_MODULE_ID, ...rest, registry: (tool, input, call) => run(tool, input, call) }),
    ...(services ?? {}),
  } as OfficialModuleContext
  bindWebsiteContext(ctx)
  const isAdmin = admins ?? (() => true)
  bindTestPageHost({
    member: async (userId) =>
      isAdmin(userId)
        ? { id: userId, role: 'admin', roles: ['admin', 'member'], admin: true }
        : { id: userId, role: 'member', roles: ['member'], admin: false },
    run: (tool, input, call) => run(tool, input, call),
  })
  bindTestPageActions({ runAsClick: (userId, tool, input) => run(tool, input, owner(userId)) })
  return { ctx, calls }
}
