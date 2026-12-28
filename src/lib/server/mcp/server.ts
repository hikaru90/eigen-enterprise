import type { WiredKernel } from '../../../../modules/index'
import type { McpToolContext } from './tools'
import { randomUUID } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { moduleInactiveError, type ActivationStore } from '$lib/kernel/modules'
import { strictToolSchema, toolInputJsonSchema, toolOutputJsonSchema } from '$lib/kernel/openapi'
import type { KernelRegistry } from '$lib/kernel/registry'
import { splitToolImage } from '$lib/kernel/tool-image'
import { sanitizeMcpToolResult } from '$lib/server/observability/strip-embeddings'

export type McpToolListing = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  outputSchema?: Record<string, unknown>
}

/**
 * Pure MCP tools/list projection of a kernel registry. When an activation
 * store is given, tools of inactive modules are omitted (fail closed). When the
 * caller's kernel roles are given, only the tools those roles may execute are
 * listed (admin-only tools are not shown to a member).
 */
export async function listMcpTools(
  registry: Pick<KernelRegistry, 'list'>,
  activations?: Pick<ActivationStore, 'get'>,
  callerRoles?: readonly string[],
): Promise<McpToolListing[]> {
  const out: McpToolListing[] = []
  for (const tool of registry.list()) {
    if (activations && !(await activations.get(tool.module))) continue
    if (callerRoles && !tool.permission.roles.some((role) => callerRoles.includes(role))) continue
    out.push({
      name: tool.name,
      description: tool.summary,
      inputSchema: strictToolSchema(toolInputJsonSchema(tool.inputSchema)),
      ...(tool.outputSchema === undefined
        ? {}
        : { outputSchema: strictToolSchema(toolOutputJsonSchema(tool.outputSchema)) }),
    })
  }
  return out
}

/**
 * MCP callers are session users (kind human) or Bearer API keys (kind agent),
 * and either way they hold exactly the person's kernel roles (kernelRolesFor:
 * admins ['admin', 'member'], members ['member']) — never more (owner,
 * 2026-12-14: "there should be admin only mcp tools"). A key never holds the
 * 'agent' role: that is the role of the box's own service principals, and
 * would open every ['admin', 'agent'] tool to a member's key.
 */
function toKernelPrincipal(
  context: McpToolContext,
  roles: readonly string[],
): {
  id: string
  kind: 'human' | 'agent'
  roles: string[]
} {
  return { id: context.userId, kind: context.authenticatedApiKey ? 'agent' : 'human', roles: [...roles] }
}

export function createMcpServer(
  context: McpToolContext,
  /** The booted process kernel (routes pass `await appKernel()`). */
  kernel: WiredKernel,
  /** The caller's kernel roles (kernelRolesFor of their company role), read for this request. */
  roles: readonly string[],
): Server {
  if (roles.length === 0) throw new Error(`MCP caller ${context.userId} has no kernel roles`)
  const server = new Server(
    {
      name: 'eigen-memory',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
      },
    },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: await listMcpTools(kernel.registry, kernel.activations, roles),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const descriptor = kernel.registry.get(name)
    if (!descriptor) {
      throw new Error(`Unknown tool: ${name}`)
    }
    if (!(await kernel.activations.get(descriptor.module))) {
      throw await moduleInactiveError(kernel.activations, descriptor.module, name)
    }

    const { result, image } = splitToolImage(
      sanitizeMcpToolResult(
        await kernel.registry.execute(name, request.params.arguments ?? {}, {
          principal: toKernelPrincipal(context, roles),
          requestId: randomUUID(),
        }),
      ),
    )
    // A tool that advertises an outputSchema must return structuredContent:
    // MCP clients reject the call otherwise. The text copy stays for clients
    // that only read content.
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(result),
        },
        // A drawn post, say: the model looks at it instead of reading its bytes.
        ...(image ? [{ type: 'image' as const, data: image.dataB64, mimeType: image.mime }] : []),
      ],
      ...(descriptor.outputSchema === undefined
        ? {}
        : { structuredContent: result as Record<string, unknown> }),
    }
  })

  return server
}
