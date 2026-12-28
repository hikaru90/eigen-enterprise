import type { WiredKernel } from '../../../../modules/index'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { ModuleRegistry, InMemoryActivationStore } from '$lib/kernel/modules'
import type { PrincipalStore } from '$lib/kernel/principals'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'

const { handlerMap } = vi.hoisted(() => ({ handlerMap: new Map() }))

vi.mock('@modelcontextprotocol/sdk/server/index.js', () => ({
  Server: class MockServer {
    setRequestHandler(schema: unknown, handler: unknown) {
      handlerMap.set(schema, handler)
    }
  },
}))

vi.mock('@modelcontextprotocol/sdk/types.js', () => ({
  ListToolsRequestSchema: Symbol.for('list-tools'),
  CallToolRequestSchema: Symbol.for('call-tool'),
}))

const noopPrincipalStore: PrincipalStore = {
  getById: async () => null,
  getByApiKey: async () => null,
}

function descriptor(
  name: string,
  module: string,
  handler: (ctx: ToolContext, input: unknown) => Promise<unknown>,
  auditClass: ToolDescriptor['auditClass'] = 'read',
): ToolDescriptor {
  return {
    name,
    module,
    summary: `${name} summary`,
    inputSchema: z.object({ value: z.string() }),
    permission: { roles: ['admin', 'agent'] },
    auditClass,
    activity: () => 'Did a test action',
    handler,
  }
}

async function makeFixtureKernel(activeModules: string[] = []): Promise<{
  kernel: WiredKernel
  eventSink: InMemoryEventSink
  handlerCalls: Array<{ ctx: ToolContext; input: unknown }>
}> {
  const activations = new InMemoryActivationStore()
  const eventSink = new InMemoryEventSink()
  const registry = new KernelRegistry({ eventSink, activationStore: activations })
  const handlerCalls: Array<{ ctx: ToolContext; input: unknown }> = []

  registry.register(
    descriptor('alpha.echo', 'alpha', async (ctx, input) => {
      handlerCalls.push({ ctx, input })
      return { echoed: input }
    }),
  )
  registry.register(
    descriptor('alpha.wipe', 'alpha', async () => ({ wiped: true }), 'mutate'),
  )
  registry.register(
    descriptor('beta.read', 'beta', async () => ({ from: 'beta' })),
  )

  const modules = new ModuleRegistry(activations)
  modules.register({
    id: 'alpha',
    name: 'Alpha',
    version: '0.1.0',
    tools: ['alpha.echo', 'alpha.wipe'],
    permissions: { roles: ['admin'] },
  })
  modules.register({
    id: 'beta',
    name: 'Beta',
    version: '0.1.0',
    tools: ['beta.read'],
    permissions: { roles: ['admin'] },
  })

  for (const id of activeModules) await activations.set(id, true)

  return {
    kernel: {
      registry,
      modules,
      activations,
      principals: noopPrincipalStore,
      approvals: new InMemoryApprovalStore(),
      eventSink,
    },
    eventSink,
    handlerCalls,
  }
}

async function handlers(kernel: WiredKernel, roles: string[] = ['admin', 'member']) {
  const { createMcpServer } = await import('./server')
  createMcpServer({ userId: 'u1' }, kernel, roles)
  return {
    list: handlerMap.get(Symbol.for('list-tools')) as () => Promise<{
      tools: Array<{ name: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown> }>
    }>,
    call: handlerMap.get(Symbol.for('call-tool')) as (request: {
      params: { name: string; arguments?: unknown }
    }) => Promise<{ content: Array<{ type: string; text: string }> }>,
  }
}

describe('createMcpServer over a kernel registry', () => {
  it('lists only tools of active modules (fail closed), with zod-derived input schemas', async () => {
    const { kernel } = await makeFixtureKernel(['alpha'])
    const { list } = await handlers(kernel)

    const result = await list()
    expect(result.tools.map((t) => t.name)).toEqual(['alpha.echo', 'alpha.wipe'])
    expect(result.tools[0].inputSchema).toMatchObject({
      type: 'object',
      required: ['value'],
    })
  })

  it('advertises outputSchema in tools/list only when the descriptor declares one', async () => {
    const { kernel } = await makeFixtureKernel(['beta'])
    kernel.registry.register({
      name: 'beta.structured',
      module: 'beta',
      summary: 'returns a typed payload',
      inputSchema: z.object({ value: z.string() }),
      outputSchema: z.object({ doubled: z.number() }),
      permission: { roles: ['admin', 'agent'] },
      auditClass: 'read',
      handler: async () => ({ doubled: 2 }),
    })
    const { list } = await handlers(kernel)

    const tools = (await list()).tools
    const structured = tools.find((t) => t.name === 'beta.structured')
    expect(structured?.outputSchema).toMatchObject({ type: 'object', required: ['doubled'] })
    expect(structured?.outputSchema?.properties).toMatchObject({ doubled: { type: 'number' } })

    const plain = tools.find((t) => t.name === 'beta.read')
    expect(plain).toBeDefined()
    expect('outputSchema' in plain!).toBe(false)
  })

  it('returns structuredContent for a tool with an outputSchema (MCP clients require it)', async () => {
    const { kernel } = await makeFixtureKernel(['beta'])
    kernel.registry.register({
      name: 'beta.structured',
      module: 'beta',
      summary: 'returns a typed payload',
      inputSchema: z.object({ value: z.string() }),
      outputSchema: z.object({ doubled: z.number() }),
      permission: { roles: ['admin', 'agent'] },
      auditClass: 'read',
      handler: async () => ({ doubled: 2 }),
    })
    const { call } = await handlers(kernel)

    const structured = (await call({
      params: { name: 'beta.structured', arguments: { value: 'x' } },
    })) as { content: Array<{ text: string }>; structuredContent?: unknown }
    expect(structured.structuredContent).toEqual({ doubled: 2 })
    expect(JSON.parse(structured.content[0].text)).toEqual({ doubled: 2 })

    const plain = (await call({ params: { name: 'beta.read', arguments: { value: 'x' } } })) as {
      structuredContent?: unknown
    }
    expect('structuredContent' in plain).toBe(false)
  })

  it('sends a picture in a result as a picture, not as text', async () => {
    const { kernel } = await makeFixtureKernel(['beta'])
    kernel.registry.register({
      name: 'beta.draw',
      module: 'beta',
      summary: 'draws',
      inputSchema: z.object({}),
      permission: { roles: ['admin', 'agent'] },
      auditClass: 'read',
      handler: async () => ({ width: 10, image: { mime: 'image/png', dataB64: 'cG5n' } }),
    })
    const { call } = await handlers(kernel)

    const out = (await call({ params: { name: 'beta.draw', arguments: {} } })) as { content: Array<Record<string, string>> }
    expect(out.content.find((c) => c.type === 'image')).toEqual({ type: 'image', data: 'cG5n', mimeType: 'image/png' })
    expect(out.content.filter((c) => c.type === 'text').map((c) => c.text).join('')).not.toContain('cG5n')
  })

  it('lists nothing when every module is inactive', async () => {
    const { kernel } = await makeFixtureKernel([])
    const { list } = await handlers(kernel)
    expect((await list()).tools).toEqual([])
  })

  it('dispatches calls through registry.execute with the session-user principal', async () => {
    const { kernel, handlerCalls } = await makeFixtureKernel(['alpha'])
    const { call } = await handlers(kernel)

    const result = await call({
      params: { name: 'alpha.echo', arguments: { value: 'hello' } },
    })
    expect(JSON.parse(result.content[0].text)).toEqual({ echoed: { value: 'hello' } })
    expect(handlerCalls).toHaveLength(1)
    expect(handlerCalls[0].ctx.principal).toEqual({
      id: 'u1',
      kind: 'human',
      roles: ['admin', 'member'],
    })
  })

  it('owner 2026-12-14: a member neither sees nor runs an admin-only tool', async () => {
    const { kernel, handlerCalls } = await makeFixtureKernel(['alpha'])
    const { list, call } = await handlers(kernel, ['member'])

    expect((await list()).tools).toEqual([])
    await expect(call({ params: { name: 'alpha.echo', arguments: { value: 'x' } } })).rejects.toMatchObject({
      code: 'permission_denied',
    })
    expect(handlerCalls).toEqual([])
  })

  it('refuses a caller without kernel roles', async () => {
    const { kernel } = await makeFixtureKernel(['alpha'])
    const { createMcpServer } = await import('./server')
    expect(() => createMcpServer({ userId: 'u1' }, kernel, [])).toThrow('has no kernel roles')
  })

  it("maps Bearer API key callers to an agent principal with exactly the person's roles (never the service role 'agent')", async () => {
    const { kernel, handlerCalls } = await makeFixtureKernel(['alpha'])
    const { createMcpServer } = await import('./server')
    createMcpServer(
      { userId: 'u1', authenticatedApiKey: { id: 'key-1', name: 'my-agent' } },
      kernel,
      ['admin', 'member'],
    )
    const call = handlerMap.get(Symbol.for('call-tool')) as (request: {
      params: { name: string; arguments?: unknown }
    }) => Promise<unknown>

    await call({ params: { name: 'alpha.echo', arguments: { value: 'x' } } })
    expect(handlerCalls).toHaveLength(1)
    expect(handlerCalls[0].ctx.principal).toEqual({
      id: 'u1',
      kind: 'agent',
      roles: ['admin', 'member'],
    })
  })

  it('throws module_inactive for calls into inactive modules', async () => {
    const { kernel } = await makeFixtureKernel([]) // nothing active
    const { call } = await handlers(kernel)

    await expect(call({ params: { name: 'alpha.echo', arguments: { value: 'x' } } })).rejects.toMatchObject(
      { code: 'module_inactive' },
    )
  })

  it('throws for unknown tools', async () => {
    const { kernel } = await makeFixtureKernel(['alpha', 'beta'])
    const { call } = await handlers(kernel)
    await expect(call({ params: { name: 'ghost.tool' } })).rejects.toThrow(/Unknown tool/)
  })

  it('emits a kernel audit event per executed call', async () => {
    const { kernel, eventSink } = await makeFixtureKernel(['alpha'])
    const { call } = await handlers(kernel)
    await call({ params: { name: 'alpha.echo', arguments: { value: 'x' } } })
    expect(eventSink.events).toHaveLength(1)
    expect(eventSink.events[0].payload).toMatchObject({ tool: 'alpha.echo', ok: true })
  })
})

describe('listMcpTools (pure)', () => {
  it('is exported and filters by activation without a server', async () => {
    const { listMcpTools } = await import('./server')
    const { kernel } = await makeFixtureKernel(['beta'])

    expect(
      (await listMcpTools(kernel.registry, kernel.activations)).map((t) => t.name),
    ).toEqual(['beta.read'])
    expect(await listMcpTools(kernel.registry)).toHaveLength(3)
    expect(await listMcpTools(kernel.registry, undefined, ['member'])).toEqual([])
    expect(await listMcpTools(kernel.registry, undefined, ['admin', 'member'])).toHaveLength(3)
  })
})
