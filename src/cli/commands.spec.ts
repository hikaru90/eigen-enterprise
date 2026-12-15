import type { CliCommandContext, CommandOutcome } from './commands'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { InMemoryApprovalStore, type ApprovalRequest } from '$lib/kernel/approvals'
import { KernelError } from '$lib/kernel/errors'
import type { ActivationStore } from '$lib/kernel/modules'
import type { KernelRegistry } from '$lib/kernel/registry'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { parseCliArgs } from './args'
import { dispatchCommand, renderOutcome, validateParsedCommand } from './commands'

/**
 * Command handlers are exercised against a fake KernelRegistry: assertions
 * cover tool names, inputs, ctx.principal mapping, and exit-code mapping.
 * No process execution — fast and deterministic.
 */

function makeTool(name: string, module: string): ToolDescriptor {
  return {
    name,
    module,
    summary: `${name} summary`,
    inputSchema: z.object({}),
    permission: { roles: ['admin'] },
    auditClass: 'read',
    handler: async () => ({}),
  }
}

const KERNEL_FAKE_TOOLS = [
  'kernel.module_list',
  'kernel.module_activate',
  'kernel.module_deactivate',
  'kernel.approvals_list',
  'kernel.approvals_decide',
].map((name) => makeTool(name, 'kernel'))

type RecordedCall = { name: string; input: unknown; ctx: ToolContext }

function makeFakeKernel(
  options: {
    tools?: ToolDescriptor[]
    activeModules?: string[]
    execute?: (name: string, input: unknown, ctx: ToolContext) => Promise<unknown>
  } = {},
) {
  const calls: RecordedCall[] = []
  const tools = options.tools ?? [
    makeTool('memory.echo', 'memory'),
    makeTool('email.send', 'email'),
    ...KERNEL_FAKE_TOOLS,
  ]
  const activeModules = new Set(options.activeModules ?? ['memory', 'email', 'kernel'])
  const activations: Pick<ActivationStore, 'get'> = {
    get: async (id) => activeModules.has(id),
  }
  const approvalStore = new InMemoryApprovalStore()
  const registry = {
    execute: async (name: string, input: unknown, ctx: ToolContext) => {
      calls.push({ name, input, ctx })
      if (options.execute) return options.execute(name, input, ctx)
      const tool = tools.find((t) => t.name === name)
      if (!tool) throw new KernelError('unknown_tool', `unknown tool: ${name}`)
      return { echoed: input }
    },
    list: (filter?: { module?: string }) =>
      tools.filter((t) => filter?.module === undefined || t.module === filter.module),
    get: (name: string) => tools.find((t) => t.name === name),
    getApprovalStore: () => approvalStore,
  }
  return {
    registry: registry as unknown as KernelRegistry,
    activations,
    approvalStore,
    calls,
  }
}

function makeCtx(
  kernel: ReturnType<typeof makeFakeKernel>,
  principal = defaultPrincipal(),
): CliCommandContext {
  return {
    registry: kernel.registry,
    activations: kernel.activations,
    principal,
    requestId: 'req-1',
  }
}

function defaultPrincipal() {
  return { id: 'principal-1', kind: 'human' as const, roles: ['admin', 'owner'] }
}

async function dispatch(argv: string[], kernel = makeFakeKernel(), principal = defaultPrincipal()) {
  const args = parseCliArgs(argv)
  return dispatchCommand(makeCtx(kernel, principal), args)
}

describe('validateParsedCommand', () => {
  it('accepts every supported command shape', () => {
    for (const argv of [
      ['status'],
      ['tool', 'list'],
      ['tool', 'list', '--namespace', 'memory'],
      ['tool', 'namespaces'],
      ['tool', 'help', 'memory.echo'],
      ['tool', 'search', 'remind', 'me'],
      ['tool', 'search', 'remind me', '--limit', '3'],
      ['tool', 'run', 'memory.echo', '--input', '{}'],
      ['module', 'list'],
      ['module', 'activate', 'memory'],
      ['module', 'deactivate', 'memory'],
      ['approvals', 'list'],
      ['approvals', 'list', '--status', 'pending'],
      ['approvals', 'decide', 'id-1', '--approve'],
      ['openapi'],
    ]) {
      expect(() => validateParsedCommand(parseCliArgs(argv))).not.toThrow()
    }
  })

  it('rejects unknown groups and actions', () => {
    expect(() => validateParsedCommand(parseCliArgs(['nope']))).toThrowError(
      /unknown command group/,
    )
    expect(() => validateParsedCommand(parseCliArgs(['tool', 'dance']))).toThrowError(
      /unknown action/,
    )
  })

  it('rejects missing positionals and flags', () => {
    expect(() => validateParsedCommand(parseCliArgs(['tool', 'run']))).toThrowError(/tool name/)
    expect(() => validateParsedCommand(parseCliArgs(['tool', 'run', 'memory.echo']))).toThrowError(
      /--input/,
    )
    expect(() => validateParsedCommand(parseCliArgs(['module', 'activate']))).toThrowError(
      /module id/,
    )
    expect(() => validateParsedCommand(parseCliArgs(['approvals', 'decide']))).toThrowError(
      /approval id/,
    )
  })

  it('rejects invalid JSON input and undecided decisions', () => {
    expect(() =>
      validateParsedCommand(parseCliArgs(['tool', 'run', 'x', '--input', '{nope'])),
    ).toThrowError(/--input is not valid JSON/)
    expect(() => validateParsedCommand(parseCliArgs(['approvals', 'decide', 'id-1']))).toThrowError(
      /exactly one of --approve or --deny/,
    )
    expect(() =>
      validateParsedCommand(parseCliArgs(['approvals', 'decide', 'id-1', '--approve', '--deny'])),
    ).toThrowError(/exactly one of --approve or --deny/)
  })
})

describe('ee status', () => {
  it('composes module_list and pending approvals through the registry', async () => {
    const kernel = makeFakeKernel()
    const outcome = await dispatch(['status'], kernel)

    expect(outcome.exitCode).toBe(0)
    expect(kernel.calls.map((c) => c.name)).toEqual(['kernel.module_list', 'kernel.approvals_list'])
    expect(kernel.calls[1].input).toEqual({ status: 'pending' })
    expect(outcome.data).toEqual({
      modules: { echoed: {} },
      pendingApprovals: { echoed: { status: 'pending' } },
    })
  })

  it('maps --principal to ctx.principal on every registry.execute call', async () => {
    const kernel = makeFakeKernel()
    await dispatch(['status'], kernel, { id: 'principal-7', kind: 'agent', roles: ['admin'] })

    for (const call of kernel.calls) {
      expect(call.ctx.principal).toEqual({ id: 'principal-7', kind: 'agent', roles: ['admin'] })
      expect(call.ctx.requestId).toBe('req-1')
    }
  })
})

describe('ee tool list', () => {
  it('omits tools of inactive modules (same fail-closed filter as MCP tools/list)', async () => {
    const kernel = makeFakeKernel({ activeModules: ['memory'] })
    const outcome = await dispatch(['tool', 'list', '--json'], kernel)

    expect(outcome.exitCode).toBe(0)
    const tools = (outcome.data as Array<{ name: string }>).map((t) => t.name)
    expect(tools).toEqual(['memory.echo'])
  })

  it('filters by --module on top of the activation filter', async () => {
    const kernel = makeFakeKernel({
      tools: [makeTool('a.x', 'a'), makeTool('b.y', 'b')],
      activeModules: ['a', 'b'],
    })
    const outcome = await dispatch(['tool', 'list', '--module', 'b'], kernel)

    expect((outcome.data as Array<{ name: string }>).map((t) => t.name)).toEqual(['b.y'])
  })

  it('filters by --namespace (the tool-name prefix) and keeps each schema for the terminal', async () => {
    const kernel = makeFakeKernel({
      tools: [makeTool('memory.a', 'memory'), makeTool('reminders.b', 'memory'), makeTool('email.c', 'email')],
    })
    const outcome = await dispatch(['tool', 'list', '--namespace', 'reminders'], kernel)
    expect(outcome.data).toEqual([{ name: 'reminders.b', description: 'reminders.b summary', inputSchema: expect.objectContaining({ type: 'object' }) }])
  })
})

describe('ee tool list — compact (the brain’s listings)', () => {
  it('one short line per tool, no schemas: the description’s first sentence, at most 100 characters', async () => {
    const long = `Lists ${'very '.repeat(40)}many things. Second sentence.`
    const kernel = makeFakeKernel({
      tools: [
        { ...makeTool('memory.a', 'memory'), summary: 'Read one note. It returns the text and its links.' },
        { ...makeTool('memory.b', 'memory'), summary: long },
      ],
    })
    const ctx = { ...makeCtx(kernel), discovery: { mayRun: () => true, compact: true } }
    const outcome = await dispatchCommand(ctx, parseCliArgs(['tool', 'list', '--namespace', 'memory']))
    const data = (outcome as { data: Array<Record<string, unknown>> }).data
    expect(data[0]).toEqual({ name: 'memory.a', description: 'Read one note.' })
    expect(data[1]!.name).toBe('memory.b')
    expect((data[1]!.description as string).length).toBeLessThanOrEqual(100)
    expect(data[1]!.description).toMatch(/^Lists very .*…$/)
    for (const row of data) expect(row).not.toHaveProperty('inputSchema')
  })
})

describe('ee tool search', () => {
  it('runs kernel.tool_search through the registry with the words as one query, as the principal', async () => {
    const kernel = makeFakeKernel({ tools: [makeTool('kernel.tool_search', 'kernel')] })
    const outcome = await dispatch(['tool', 'search', 'remind', 'me', 'tomorrow'], kernel)
    expect(outcome.exitCode).toBe(0)
    expect(kernel.calls).toHaveLength(1)
    expect(kernel.calls[0]).toMatchObject({
      name: 'kernel.tool_search',
      input: { query: 'remind me tomorrow' },
      ctx: { principal: defaultPrincipal(), requestId: 'req-1' },
    })
  })

  it('passes --limit as a number; a limit outside 1–10 or not a whole number is a usage error', async () => {
    const kernel = makeFakeKernel()
    await dispatch(['tool', 'search', 'files', '--limit', '3'], kernel)
    expect(kernel.calls[0]!.input).toEqual({ query: 'files', limit: 3 })
    for (const bad of ['0', '11', '2.5', 'many']) {
      expect(() => validateParsedCommand(parseCliArgs(['tool', 'search', 'files', '--limit', bad]))).toThrowError(/--limit/)
    }
  })

  it('needs words', () => {
    expect(() => validateParsedCommand(parseCliArgs(['tool', 'search']))).toThrowError(/what you want to do/)
  })

  it('renders hits as lines and the top hit’s input schema for the terminal', () => {
    const rendered = renderOutcome(
      {
        exitCode: 0,
        data: {
          results: [
            { name: 'reminders.create', summary: 'Create a reminder.' },
            { name: 'memory.create_task', summary: 'Create a task.' },
          ],
          topSchema: { type: 'object', properties: { title: { type: 'string' } } },
        },
      },
      false,
    )
    expect(rendered.stdout).toMatch(/^reminders\.create — Create a reminder\.\nmemory\.create_task — Create a task\./)
    expect(rendered.stdout).toMatch(/input of reminders\.create:/)
    expect(rendered.stdout).toMatch(/"title"/)
  })
})

describe('ee tool namespaces / tool help', () => {
  it('namespaces counts the active tools per name prefix', async () => {
    const kernel = makeFakeKernel({
      tools: [makeTool('memory.a', 'memory'), makeTool('memory.b', 'memory'), makeTool('reminders.c', 'memory'), makeTool('email.d', 'email')],
      activeModules: ['memory'],
    })
    const outcome = await dispatch(['tool', 'namespaces'], kernel)
    expect(outcome).toEqual({ exitCode: 0, data: [{ namespace: 'memory', tools: 2 }, { namespace: 'reminders', tools: 1 }] })
  })

  it('help returns one tool’s description, input schema and whether its module is active', async () => {
    const kernel = makeFakeKernel({ activeModules: ['email'] })
    const outcome = await dispatch(['tool', 'help', 'memory.echo'], kernel)
    expect(outcome).toEqual({
      exitCode: 0,
      data: {
        name: 'memory.echo',
        description: 'memory.echo summary',
        module: 'memory',
        auditClass: 'read',
        active: false,
        inputSchema: expect.objectContaining({ type: 'object' }),
      },
    })
  })

  it('help of an unknown tool exits 1 with unknown_tool; help needs a tool name', async () => {
    expect(await dispatch(['tool', 'help', 'nope.x'])).toMatchObject({ exitCode: 1, error: { code: 'unknown_tool' } })
    expect(() => validateParsedCommand(parseCliArgs(['tool', 'help']))).toThrowError(/missing tool name/)
  })
})

describe('ee tool run', () => {
  it('executes the named tool with parsed JSON input and the resolved principal', async () => {
    const kernel = makeFakeKernel()
    const outcome = await dispatch(
      ['tool', 'run', 'memory.echo', '--input', '{"thought":"hi"}'],
      kernel,
    )

    expect(outcome.exitCode).toBe(0)
    expect(kernel.calls).toHaveLength(1)
    expect(kernel.calls[0]).toMatchObject({
      name: 'memory.echo',
      input: { thought: 'hi' },
    })
    expect(kernel.calls[0].ctx.principal.id).toBe('principal-1')
  })

  it('maps invalid JSON to exit 1 with code invalid_json', async () => {
    const outcome = await dispatch(['tool', 'run', 'x', '--input', '{broken'])
    expect(outcome.exitCode).toBe(1)
    expect(outcome).toMatchObject({ error: { code: 'invalid_json' } })
  })

  it('maps approval_required to exit 3 and includes the pending approval id when available', async () => {
    const pending: ApprovalRequest = {
      id: 'appr-77',
      toolName: 'email.send_mail',
      input: {},
      principalId: 'principal-1',
      status: 'pending',
    }
    const kernel = makeFakeKernel({
      execute: async (name) => {
        if (name === 'email.send_mail') {
          throw new KernelError('approval_required', `tool ${name} requires approval`)
        }
        return {}
      },
    })
    await kernel.approvalStore.create(pending)

    const outcome = await dispatch(['tool', 'run', 'email.send_mail', '--input', '{}'], kernel)
    expect(outcome.exitCode).toBe(3)
    expect(outcome).toMatchObject({
      error: { code: 'approval_required', approvalId: 'appr-77' },
    })
  })

  it('omits the approval id when the store has none (message only)', async () => {
    const kernel = makeFakeKernel({
      execute: async () => {
        throw new KernelError('approval_required', 'tool email.send_mail requires approval')
      },
    })
    const outcome = await dispatch(['tool', 'run', 'email.send_mail', '--input', '{}'], kernel)

    expect(outcome.exitCode).toBe(3)
    expect(outcome.exitCode === 3 && outcome.error.approvalId).toBeUndefined()
  })

  it('surfaces permission_denied with its code at exit 1', async () => {
    const kernel = makeFakeKernel({
      execute: async () => {
        throw new KernelError('permission_denied', 'principal is not permitted')
      },
    })
    const outcome = await dispatch(['tool', 'run', 'email.send_mail', '--input', '{}'], kernel)

    expect(outcome.exitCode).toBe(1)
    expect(outcome).toMatchObject({ error: { code: 'permission_denied' } })
  })

  it('maps non-kernel errors to code "error" at exit 1', async () => {
    const kernel = makeFakeKernel({
      execute: async () => {
        throw new Error('unknown module: ghost')
      },
    })
    const outcome = await dispatch(['module', 'activate', 'ghost'], kernel)

    expect(outcome.exitCode).toBe(1)
    expect(outcome).toMatchObject({ error: { code: 'error', message: 'unknown module: ghost' } })
  })
})

describe('ee module', () => {
  it('activate/deactivate route to the kernel.module_* tools with { module_id }', async () => {
    const kernel = makeFakeKernel()
    await dispatch(['module', 'activate', 'memory'], kernel)
    await dispatch(['module', 'deactivate', 'memory'], kernel)

    expect(kernel.calls.map((c) => [c.name, c.input])).toEqual([
      ['kernel.module_activate', { module_id: 'memory' }],
      ['kernel.module_deactivate', { module_id: 'memory' }],
    ])
  })

  it('lists modules via kernel.module_list', async () => {
    const kernel = makeFakeKernel()
    await dispatch(['module', 'list'], kernel)
    expect(kernel.calls[0].name).toBe('kernel.module_list')
  })
})

describe('ee approvals', () => {
  it('list passes the optional --status through', async () => {
    const kernel = makeFakeKernel()
    await dispatch(['approvals', 'list'], kernel)
    await dispatch(['approvals', 'list', '--status', 'denied'], kernel)

    expect(kernel.calls.map((c) => [c.name, c.input])).toEqual([
      ['kernel.approvals_list', {}],
      ['kernel.approvals_list', { status: 'denied' }],
    ])
  })

  it('decide maps --approve/--deny to the decision enum', async () => {
    const kernel = makeFakeKernel()
    await dispatch(['approvals', 'decide', 'id-1', '--approve'], kernel)
    await dispatch(['approvals', 'decide', 'id-2', '--deny'], kernel)

    expect(kernel.calls.map((c) => [c.name, c.input])).toEqual([
      ['kernel.approvals_decide', { approval_id: 'id-1', decision: 'approved' }],
      ['kernel.approvals_decide', { approval_id: 'id-2', decision: 'denied' }],
    ])
  })
})

describe('ee openapi', () => {
  it('returns an OpenAPI document over the registry surface', async () => {
    const kernel = makeFakeKernel()
    const outcome = await dispatch(['openapi'], kernel)

    expect(outcome.exitCode).toBe(0)
    expect((outcome.data as { openapi: string }).openapi).toBe('3.1.0')
  })
})

describe('unknown commands', () => {
  it('fail with usage at exit 1', async () => {
    const outcome = await dispatch(['wat'])
    expect(outcome.exitCode).toBe(1)
    expect(outcome).toMatchObject({ error: { code: 'usage' } })
  })
})

describe('renderOutcome', () => {
  it('renders success data as JSON when --json is set', () => {
    const outcome: CommandOutcome = { exitCode: 0, data: { modules: [] } }
    const rendered = renderOutcome(outcome, true)
    expect(rendered.stdout).toBe(JSON.stringify({ modules: [] }, null, 2))
    expect(rendered.stderr).toBe('')
  })

  it('renders module lists as human-readable lines by default', () => {
    const outcome: CommandOutcome = {
      exitCode: 0,
      data: [{ id: 'memory', name: 'Memory', version: '0.1.0', tools: ['a', 'b'], active: true }],
    }
    const rendered = renderOutcome(outcome, false)
    expect(rendered.stdout).toMatch(/memory/)
    expect(rendered.stdout).toMatch(/active/)
  })

  it('renders errors as structured JSON on stderr', () => {
    const outcome: CommandOutcome = {
      exitCode: 3,
      error: { code: 'approval_required', message: 'awaiting approval', approvalId: 'appr-1' },
    }
    const rendered = renderOutcome(outcome, false)
    expect(rendered.stdout).toBe('')
    const payload = JSON.parse(rendered.stderr)
    expect(payload).toEqual({
      code: 'approval_required',
      message: 'awaiting approval',
      approvalId: 'appr-1',
    })
  })
})
