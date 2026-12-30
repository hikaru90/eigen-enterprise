import type { GatewayCompleteFn } from './gateway-model'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createAdminTools, kernelManifest } from '$lib/kernel/admin-tools'
import { InMemoryApprovalStore } from '$lib/kernel/approvals'
import type { EngineContext } from '$lib/kernel/engine'
import {
  createPersonToolExecutor,
  DurableLoopEngine,
  type BackgroundToolCall,
  type BackgroundToolExecutor,
} from '$lib/kernel/engines/durable'
import { KernelError } from '$lib/kernel/errors'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import { projectSnapshot } from '$lib/server/agent-runs/project'
import { getCurrentTraceGroupId, openTraceWork, runWithTrace } from '$lib/server/activity/trace-context'
import { InMemoryDurableConversationIndex } from './conversation-index'
import {
  acquireAgentStateLock,
  getDurableHarness,
  releaseAgentStateLock,
  resetDurableHarnessSingletonForTests,
  resolveAgentStateDir,
  type ResumedChatTurn,
} from './durable-harness'
import { BACKGROUND_CONTEXT } from './pi-durable'
import type { QuestionBudget } from './question-budget'
import { FileIndex } from './test-fixtures/file-index'

/**
 * Real pi-durable 1.3.0 on a temp SQLite file; only the gateway completion is
 * scripted (never a real LLM). Proves the engine ↔ harness ↔ kernel bridge.
 */

type Turn = { text?: string; reasoning?: string; call?: { name: string; args: Record<string, unknown> }; finish?: string }

/** Scripted gateway: per billing user, a queue of assistant turns (OpenAI response shape). */
function scriptedGateway(scripts: Record<string, Turn[]>) {
  const seen: Array<{ userId: string; messages: unknown[]; toolChoice?: string }> = []
  const complete: GatewayCompleteFn = async (input) => {
    seen.push({ userId: input.userId, messages: input.messages, ...(input.toolChoice ? { toolChoice: input.toolChoice } : {}) })
    const turn = scripts[input.userId]?.shift()
    if (!turn) throw new Error(`no scripted turn left for ${input.userId}`)
    const message = turn.call
      ? {
          role: 'assistant',
          content: '',
          tool_calls: [{ id: `call_${seen.length}`, type: 'function', function: { name: turn.call.name, arguments: JSON.stringify(turn.call.args) } }],
        }
      : { role: 'assistant', content: turn.text ?? '', ...(turn.reasoning ? { reasoning_content: turn.reasoning } : {}) }
    return {
      choices: [{ message, finish_reason: turn.finish ?? (turn.call ? 'tool_calls' : 'stop') }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }
  }
  return { complete, seen }
}

function engineCtx(principalId: string, llmUserId: string, executed: string[]): EngineContext {
  return {
    agent: { id: 'orchestrator', task: 'assistant.turn' },
    instructions: { kind: 'engine-default' },
    llmUserId,
    listTools: () => [
      {
        name: 'memory.echo',
        summary: 'Echo back the input',
        inputJsonSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      },
    ],
    executeTool: async (name: string, args: unknown) => {
      executed.push(`${principalId}:${name}:${JSON.stringify(args)}`)
      return { echoed: (args as { text: string }).text, as: principalId }
    },
  } as unknown as EngineContext
}

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ee-durable-'))
  resetDurableHarnessSingletonForTests()
})

afterEach(() => {
  resetDurableHarnessSingletonForTests()
  rmSync(dir, { recursive: true, force: true })
})

/** Records background tool calls; answers as the recorded principal. */
function recordingExecutor(executed: string[]): BackgroundToolExecutor {
  return async (call: BackgroundToolCall) => {
    executed.push(`${call.personId}:${call.tool}:${JSON.stringify(call.args)}`)
    return { echoed: call.args.text, as: call.personId }
  }
}

/** A tool executor that must never be reached (chat-only tests). */
const noBackgroundTools: BackgroundToolExecutor = async (call) => {
  throw new Error(`unexpected background tool call ${call.tool}`)
}

const ECHO_SURFACE = [
  {
    name: 'memory.echo',
    description: 'Echo back the input',
    parametersJsonSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
]

function harnessDeps(
  complete: GatewayCompleteFn,
  options: {
    index?: InMemoryDurableConversationIndex | FileIndex
    runAsPrincipal?: BackgroundToolExecutor
    mirrored?: ResumedChatTurn[]
    exchanges?: Array<{ conversationKey: string; person: string; reply: string }>
    questionBudget?: QuestionBudget
  } = {},
) {
  return {
    env: { EE_AGENT_STATE_DIR: dir },
    index: options.index ?? new InMemoryDurableConversationIndex(),
    complete,
    onReport: () => {},
    runAsPrincipal: options.runAsPrincipal ?? noBackgroundTools,
    mirrorResumedChatTurn: async (turn: ResumedChatTurn) => {
      if (!options.mirrored) throw new Error(`unexpected chat mirror of ${turn.conversationKey}`)
      options.mirrored.push(turn)
    },
    onChatExchange: async ({ row, person, reply }: { row: { conversationKey: string }; person: string; reply: string }) => {
      options.exchanges?.push({ conversationKey: row.conversationKey, person, reply })
    },
    onChatCompacted: async () => {},
    // No limit unless a test sets one (question-budget.spec.ts covers the budget itself).
    questionBudget: options.questionBudget ?? { beforeStep: async () => null },
  }
}

function engineFor(complete: GatewayCompleteFn) {
  const index = new InMemoryDurableConversationIndex()
  const deps = harnessDeps(complete, { index })
  const engine = new DurableLoopEngine({
    harness: {
      conversation: async (input) => (await getDurableHarness(deps)).engineHarness.conversation(input),
      startBackgroundRun: async (input) => (await getDurableHarness(deps)).engineHarness.startBackgroundRun(input),
    },
    instructions: 'You are a test agent.',
  })
  return { engine, index }
}

describe('resolveAgentStateDir (D2: never a default location)', () => {
  it('prefers EE_AGENT_STATE_DIR, then $EE_STATE_DIR/agent, else fails loud', () => {
    expect(resolveAgentStateDir({ EE_AGENT_STATE_DIR: '/x', EE_STATE_DIR: '/y' })).toBe('/x')
    expect(resolveAgentStateDir({ EE_STATE_DIR: '/var/lib/ee-state/os' })).toBe('/var/lib/ee-state/os/agent')
    expect(() => resolveAgentStateDir({})).toThrow(/not configured/)
  })
})

describe('agent state lock (D3: one owner per file)', () => {
  it('a live other owner blocks acquisition (async, bounded), then fails loud', async () => {
    writeFileSync(join(dir, 'agent.lock'), String(process.ppid)) // the test runner's parent: alive
    const started = Date.now()
    await expect(acquireAgentStateLock(dir, { retryWindowMs: 300, pollMs: 50 })).rejects.toThrow(/owned by pid/)
    expect(Date.now() - started).toBeGreaterThanOrEqual(250)
  })

  it('steals a dead owner\'s lock and releases only its own stamp', async () => {
    writeFileSync(join(dir, 'agent.lock'), '999999999')
    const lock = await acquireAgentStateLock(dir, { retryWindowMs: 100 })
    expect(readFileSync(join(dir, 'agent.lock'), 'utf8')).toBe(String(process.pid))
    releaseAgentStateLock(lock)
    expect(() => readFileSync(join(dir, 'agent.lock'))).toThrow()
  })

  it('does not block the event loop while waiting', async () => {
    writeFileSync(join(dir, 'agent.lock'), String(process.ppid))
    let ticks = 0
    const timer = setInterval(() => ticks++, 10)
    await acquireAgentStateLock(dir, { retryWindowMs: 200, pollMs: 50 }).catch(() => {})
    clearInterval(timer)
    expect(ticks).toBeGreaterThan(5)
  })
})

describe('durable engine over real pi-durable', () => {
  it('wish 7cab338c: a chat with no name is handed on for naming after its exchange; a named one is not', async () => {
    const { complete } = scriptedGateway({ alice: [{ text: 'hello alice' }, { text: 'again' }] })
    const index = new InMemoryDurableConversationIndex()
    const exchanges: Array<{ conversationKey: string; person: string; reply: string }> = []
    const deps = harnessDeps(complete, { index, exchanges })
    const engine = new DurableLoopEngine({
      harness: {
        conversation: async (input) => (await getDurableHarness(deps)).engineHarness.conversation(input),
        startBackgroundRun: async (input) => (await getDurableHarness(deps)).engineHarness.startBackgroundRun(input),
      },
      instructions: 'You are a test agent.',
    })
    const ctx = { ...engineCtx('alice', 'alice', []), ownerText: 'hi' } as EngineContext
    await engine.run('s1', '[context]\n\nhi', ctx)
    await vi.waitFor(() => expect(exchanges).toEqual([{ conversationKey: 'orchestrator:s1', person: 'hi', reply: 'hello alice' }]))
    const row = (await index.resolveByConversationKey('orchestrator:s1'))!
    await index.setUserTitle(row.id, 'Mine')
    await engine.run('s1', 'more', engineCtx('alice', 'alice', []))
    await new Promise((r) => setTimeout(r, 20))
    expect(exchanges).toHaveLength(1)
  })

  it('wish e4b3ffab: a manual compaction of a short conversation finds nothing to compact', async () => {
    const { complete } = scriptedGateway({ alice: [{ text: 'hello alice' }] })
    const { engine, index } = engineFor(complete)
    await engine.run('s1', 'hi', engineCtx('alice', 'alice', []))
    const row = (await index.resolveByConversationKey('orchestrator:s1'))!
    const box = await getDurableHarness(harnessDeps(complete))
    await expect(box.compact(row.piConversationId)).resolves.toBe('nothing_to_compact')
  })

  it('answers a plain turn and indexes the conversation for billing attribution', async () => {
    const { complete, seen } = scriptedGateway({ alice: [{ text: 'hello alice' }] })
    const { engine, index } = engineFor(complete)
    const reply = await engine.run('s1', 'hi', engineCtx('alice', 'alice', []))
    expect(reply).toBe('hello alice')
    expect(seen[0]?.userId).toBe('alice')
    expect(await index.resolveByConversationKey('orchestrator:s1')).toMatchObject({ llmUserId: 'alice' })
  })

  it("a reasoning model's reasoning reaches the surface as a thinking step before the reply; the model never gets it back", async () => {
    const { complete, seen } = scriptedGateway({ alice: [{ text: 'hello alice', reasoning: 'Alice greets me.' }, { text: 'again' }] })
    const { engine } = engineFor(complete)
    const surfaced: unknown[] = []
    const ctx = { ...engineCtx('alice', 'alice', []), surfaceEvent: (event: unknown) => surfaced.push(event) }
    await expect(engine.run('s1', 'hi', ctx as EngineContext)).resolves.toBe('hello alice')
    expect(surfaced).toEqual([{ type: 'thinking', content: 'Alice greets me.' }])
    await engine.run('s1', 'and now?', ctx as EngineContext)
    expect(JSON.stringify(seen[1]?.messages)).not.toContain('Alice greets me.')
  })

  it('a tool call runs through the kernel bridge, and the model sees the result', async () => {
    const executed: string[] = []
    const { complete, seen } = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'ping' } } }, { text: 'done' }],
    })
    const { engine } = engineFor(complete)
    expect(await engine.run('s1', 'echo ping', engineCtx('alice', 'alice', executed))).toBe('done')
    expect(executed).toEqual(['alice:memory.echo:{"text":"ping"}'])
    const second = JSON.stringify(seen[1]?.messages)
    expect(second).toContain('"role":"tool"')
    expect(second).toContain('ping')
  })

  it('each tool call reaches the surface as a step: started, then ended with a secret-free result summary', async () => {
    const { complete } = scriptedGateway({
      alice: [
        { call: { name: 'memory.echo', args: { text: 'ping' } } },
        { call: { name: 'memory.echo', args: { text: 'boom' } } },
        { text: 'done' },
      ],
    })
    const { engine } = engineFor(complete)
    const surface: unknown[] = []
    const ctx = {
      ...engineCtx('alice', 'alice', []),
      executeTool: async (_name: string, args: unknown) => {
        if ((args as { text: string }).text === 'boom') throw new KernelError('invalid_input', 'text must not be boom')
        return { echoed: 'ping', token: 'sk-secret' }
      },
      surfaceEvent: (e: unknown) => surface.push(e),
    } as unknown as EngineContext
    expect(await engine.run('s1', 'echo twice', ctx)).toBe('done')
    expect(surface).toEqual([
      { type: 'tool.preview', stepId: expect.any(String), tool: 'memory.echo', inputSummary: 'text: ping' },
      { type: 'tool.finished', stepId: expect.any(String), tool: 'memory.echo', failed: false, resultSummary: 'echoed: ping · token: [hidden]' },
      { type: 'tool.preview', stepId: expect.any(String), tool: 'memory.echo', inputSummary: 'text: boom' },
      { type: 'tool.finished', stepId: expect.any(String), tool: 'memory.echo', failed: true, correctable: true, resultSummary: 'text must not be boom' },
    ])
    const [start, end] = surface as Array<{ stepId: string }>
    expect(start!.stepId).toBe(end!.stepId)
  })

  it('two users at once: each tool call runs as its own dispatch, never the other one', async () => {
    const executed: string[] = []
    const { complete } = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'a' } } }, { text: 'alice done' }],
      bob: [{ call: { name: 'memory.echo', args: { text: 'b' } } }, { text: 'bob done' }],
    })
    const { engine } = engineFor(complete)
    const [a, b] = await Promise.all([
      engine.run('sa', 'x', engineCtx('alice', 'alice', executed)),
      engine.run('sb', 'y', engineCtx('bob', 'bob', executed)),
    ])
    expect([a, b]).toEqual(['alice done', 'bob done'])
    expect(executed.sort()).toEqual(['alice:memory.echo:{"text":"a"}', 'bob:memory.echo:{"text":"b"}'])
  })

  it('an approval-gated tool reports approval_pending to the model instead of failing the run', async () => {
    const { complete, seen } = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'publish' } } }, { text: 'pending approval' }],
    })
    const { engine } = engineFor(complete)
    const ctx = engineCtx('alice', 'alice', [])
    ;(ctx as { executeTool: unknown }).executeTool = async () => {
      throw new KernelError('approval_required', 'needs owner', { approvalId: 'apr-1', tool: 'memory.echo' })
    }
    expect(await engine.run('s1', 'publish', ctx)).toBe('pending approval')
    expect(JSON.stringify(seen[1]?.messages)).toContain('approval_pending')
  })

  it('module_inactive comes back as a tool result; the agent activates the module and retries', async () => {
    const activations = new InMemoryActivationStore()
    const modules = new ModuleRegistry(activations)
    const registry = new KernelRegistry({ activationStore: activations })
    modules.register(kernelManifest)
    modules.register({ id: 'website', name: 'Website', version: '0.1.0', tools: ['website.list_pages'], permissions: { roles: ['admin'] } })
    await activations.set('kernel', true)
    const approvals = Object.assign(new InMemoryApprovalStore(), { list: async () => [] })
    for (const tool of createAdminTools({ eventSink: new InMemoryEventSink(), tool: () => undefined, modules, activations, approvals })) registry.register(tool)
    registry.register({
      name: 'website.list_pages',
      module: 'website',
      summary: 'List pages',
      auditClass: 'read',
      inputSchema: z.object({}),
      permission: { roles: ['admin'] },
      handler: async () => [{ slug: 'home' }],
    })
    const principal = { id: 'orchestrator', kind: 'agent' as const, roles: ['admin', 'agent'] }
    const ctx = {
      agent: { id: 'orchestrator', task: 'assistant.turn' },
      instructions: { kind: 'engine-default' },
      llmUserId: 'alice',
      listTools: () =>
        ['website.list_pages', 'kernel.module_activate'].map((name) => ({
          name,
          summary: name,
          inputJsonSchema: { type: 'object', properties: {} },
        })),
      executeTool: (name: string, input: unknown) => registry.execute(name, input, { principal, requestId: 'r1' }),
    } as unknown as EngineContext
    const { complete, seen } = scriptedGateway({
      alice: [
        { call: { name: 'website.list_pages', args: {} } },
        { call: { name: 'kernel.module_activate', args: { module_id: 'website' } } },
        { call: { name: 'website.list_pages', args: {} } },
        { text: 'You have one page: home.' },
      ],
    })
    const { engine } = engineFor(complete)
    expect(await engine.run('s1', 'what pages do I have?', ctx)).toBe('You have one page: home.')
    const afterFailure = JSON.stringify(seen[1]?.messages)
    expect(afterFailure).toContain('module_inactive')
    expect(afterFailure).toContain('kernel.module_activate')
    expect(await activations.get('website')).toBe(true)
    expect(JSON.stringify(seen[3]?.messages)).toContain('home')
  })

  it('handler and validation errors come back as structured tool results, secrets redacted', async () => {
    const { complete, seen } = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'x' } } }, { call: { name: 'memory.echo', args: { text: 'y' } } }, { text: 'could not' }],
    })
    const { engine } = engineFor(complete)
    const ctx = engineCtx('alice', 'alice', [])
    let calls = 0
    ;(ctx as { executeTool: unknown }).executeTool = async () => {
      calls++
      if (calls === 1) throw new KernelError('invalid_input', 'bad args', { api_key: 'sk-live-123', field: 'text' })
      z.object({ n: z.number() }).parse({ n: 'nope' })
    }
    expect(await engine.run('s1', 'x', ctx)).toBe('could not')
    const first = JSON.stringify(seen[1]?.messages)
    expect(first).toContain('invalid_input')
    expect(first).not.toContain('sk-live-123')
    expect(JSON.stringify(seen[2]?.messages)).toContain('invalid_input')
  })

  it('a non-tool infrastructure failure (harness) still fails loud', async () => {
    const engine = new DurableLoopEngine({
      harness: {
        conversation: async () => {
          throw new Error('durable storage unavailable')
        },
        startBackgroundRun: async () => {
          throw new Error('durable storage unavailable')
        },
      },
      instructions: 'You are a test agent.',
    })
    await expect(engine.run('s1', 'hi', engineCtx('alice', 'alice', []))).rejects.toThrow('durable storage unavailable')
  })

  it('an answer without text fails with its cause, never a stock sentence (wish c37fcfe6)', async () => {
    const { complete } = scriptedGateway({ alice: [{ text: '', finish: 'length' }], bob: [{ text: '   ' }] })
    const { engine } = engineFor(complete)
    await expect(engine.run('s1', 'hi', engineCtx('alice', 'alice', []))).rejects.toMatchObject({ name: 'EmptyReplyError', emptyCause: 'output_limit' })
    await expect(engine.run('s2', 'hi', engineCtx('bob', 'bob', []))).rejects.toMatchObject({ name: 'EmptyReplyError', emptyCause: 'no_text' })
  })

  it('a gateway failure mid-turn still fails the run (not a tool result)', async () => {
    const { complete } = scriptedGateway({ alice: [] })
    const { engine } = engineFor(complete)
    await expect(engine.run('s1', 'hi', engineCtx('alice', 'alice', []))).rejects.toThrow()
  })

  it('a failed turn leaves its record in the transcript (the run feed shows it, also after the fact)', async () => {
    const { complete } = scriptedGateway({ alice: [] })
    const { engine, index } = engineFor(complete)
    await expect(engine.run('s1', 'hi', engineCtx('alice', 'alice', []))).rejects.toThrow()
    const row = await index.resolveByConversationKey('orchestrator:s1')
    const box = await getDurableHarness(harnessDeps(complete))
    const stream = await box.events(Number(row!.piConversationId))
    const items = projectSnapshot(stream.snapshot).items
    await stream.stop()
    expect(items[0]).toEqual({ kind: 'user_input', text: 'hi' })
    expect(items.at(-1)).toMatchObject({ kind: 'run_failed', reason: 'model_error' })
  })

  it('a composed input records the owner\'s own words on its entry; the model sees the whole input', async () => {
    const { complete, seen } = scriptedGateway({ alice: [{ text: 'ok' }] })
    const { engine, index } = engineFor(complete)
    const ctx = { ...engineCtx('alice', 'alice', []), ownerText: 'build my site' } as EngineContext
    await engine.run('s1', '[injected context]\n\nbuild my site', ctx)
    expect(JSON.stringify(seen[0]?.messages)).toContain('[injected context]')
    const row = await index.resolveByConversationKey('orchestrator:s1')
    const box = await getDurableHarness(harnessDeps(complete))
    const stream = await box.events(Number(row!.piConversationId))
    const items = projectSnapshot(stream.snapshot).items
    await stream.stop()
    expect(items[0]).toEqual({ kind: 'user_input', text: 'build my site' })
  })

  it('a message sent while a turn is still running (e.g. the greeting) queues behind it — no conversation_busy', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { complete: scripted, seen } = scriptedGateway({ alice: [{ text: 'greeting' }, { text: 'answer' }] })
    let entered = false
    const complete: GatewayCompleteFn = async (input) => {
      if (!entered) {
        entered = true
        await gate // the first (greeting) model call is slow
      }
      return scripted(input)
    }
    const { engine } = engineFor(complete)
    const greeting = engine.run('s1', 'say hi', engineCtx('alice', 'alice', []))
    await vi.waitFor(() => expect(entered).toBe(true))
    const owner = engine.run('s1', 'my question', engineCtx('alice', 'alice', []))
    release()
    await expect(greeting).resolves.toBe('greeting')
    await expect(owner).resolves.toBe('answer')
    expect(JSON.stringify(seen[1]?.messages)).toContain('greeting') // answered after the greeting, in order
  })

  it('wish: a message sent while a turn works steers it — the run takes it in at its next step and one reply answers both', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { complete, seen } = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'draft' } } }, { text: 'adjusted answer' }],
    })
    const { engine } = engineFor(complete)
    let toolEntered = false
    const ctx = engineCtx('alice', 'alice', [])
    const slowTool: EngineContext = {
      ...ctx,
      executeTool: async (name: string, args: unknown) => {
        toolEntered = true
        await gate // the turn is busy in its tool step while the person writes
        return ctx.executeTool(name, args)
      },
    }
    const turn = engine.run('s1', 'write the report', slowTool)
    await vi.waitFor(() => expect(toolEntered).toBe(true))
    let joined = 0
    const steer = engine.run('s1', 'use the 2025 numbers', {
      ...engineCtx('alice', 'alice', []),
      steer: { onJoined: () => (joined += 1) },
    } as EngineContext)
    // The steering input is admitted into the busy run's inbox before the tool step ends.
    await new Promise((resolve) => setTimeout(resolve, 200))
    release()
    await expect(turn).resolves.toBe('adjusted answer')
    await expect(steer).resolves.toBe('')
    expect(joined).toBe(1)
    expect(seen).toHaveLength(2) // no turn of its own: the running one took it in
    expect(JSON.stringify(seen[1]?.messages)).toContain('use the 2025 numbers')
  })

  it('a steering message sent when no turn runs is an ordinary turn with its own reply', async () => {
    const { complete } = scriptedGateway({ alice: [{ text: 'own answer' }] })
    const { engine } = engineFor(complete)
    let joined = 0
    const reply = await engine.run('s1', 'hello', {
      ...engineCtx('alice', 'alice', []),
      steer: { onJoined: () => (joined += 1) },
    } as EngineContext)
    expect(reply).toBe('own answer')
    expect(joined).toBe(0)
  })

  it('remembers the conversation across turns (history comes from durable storage)', async () => {
    const { complete, seen } = scriptedGateway({ alice: [{ text: 'first' }, { text: 'second' }] })
    const { engine } = engineFor(complete)
    await engine.run('s1', 'one', engineCtx('alice', 'alice', []))
    await engine.run('s1', 'two', engineCtx('alice', 'alice', []))
    const history = JSON.stringify(seen[1]?.messages)
    expect(history).toContain('one')
    expect(history).toContain('first')
  })

  it('a conversation belongs to one person: another person’s dispatch on its key is refused, history untouched (CB3)', async () => {
    const { complete, seen } = scriptedGateway({ alice: [{ text: 'for alice' }], bob: [{ text: 'never' }] })
    const { engine } = engineFor(complete)
    await engine.run('s1', 'alice private words', engineCtx('alice', 'alice', []))
    await expect(engine.run('s1', 'let me in', engineCtx('bob', 'bob', []))).rejects.toThrow(/belongs to another person/)
    // Bob's model never ran, so Alice's history never reached him.
    expect(seen.map((call) => call.userId)).toEqual(['alice'])
  })
})

describe('a reply is charged for its own work only (plan/reply-cost-complete.md)', () => {
  const ALICE_REPLY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const BOB_REPLY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

  it("concurrent turns on the one shared scheduler: each model call and tool body runs in its own reply's trace", async () => {
    const scripted = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'a' } } }, { text: 'done alice' }],
      bob: [{ call: { name: 'memory.echo', args: { text: 'b' } } }, { text: 'done bob' }],
    })
    const modelTraces: Array<{ userId: string; trace?: string }> = []
    const complete: GatewayCompleteFn = async (input) => {
      modelTraces.push({ userId: input.userId, trace: getCurrentTraceGroupId() })
      return scripted.complete(input)
    }
    const toolTraces: Array<{ who: string; trace?: string }> = []
    const tracingCtx = (who: string) => {
      const ctx = engineCtx(who, who, [])
      return {
        ...ctx,
        executeTool: async (name: string, args: unknown) => {
          toolTraces.push({ who, trace: getCurrentTraceGroupId() })
          return ctx.executeTool(name, args)
        },
      } as EngineContext
    }
    const { engine } = engineFor(complete)
    await Promise.all([
      runWithTrace(ALICE_REPLY, () => engine.run('s-alice', 'hi', tracingCtx('alice'))),
      runWithTrace(BOB_REPLY, () => engine.run('s-bob', 'hi', tracingCtx('bob'))),
    ])
    const expected = (who: string) => (who === 'alice' ? ALICE_REPLY : BOB_REPLY)
    expect(modelTraces.length).toBeGreaterThanOrEqual(4)
    for (const seen of modelTraces) expect(seen.trace).toBe(expected(seen.userId))
    expect(toolTraces).toHaveLength(2)
    for (const seen of toolTraces) expect(seen.trace).toBe(expected(seen.who))
  })

  it("the chat's name is written under the reply that triggered it, counted as open work until it is done", async () => {
    const { complete } = scriptedGateway({ alice: [{ text: 'hello alice' }] })
    const index = new InMemoryDurableConversationIndex()
    const seen: Array<{ trace?: string; open: number }> = []
    const deps = {
      ...harnessDeps(complete, { index }),
      onChatExchange: async () => {
        seen.push({ trace: getCurrentTraceGroupId(), open: openTraceWork(ALICE_REPLY) })
      },
    }
    const engine = new DurableLoopEngine({
      harness: {
        conversation: async (input) => (await getDurableHarness(deps)).engineHarness.conversation(input),
        startBackgroundRun: async (input) => (await getDurableHarness(deps)).engineHarness.startBackgroundRun(input),
      },
      instructions: 'You are a test agent.',
    })
    await runWithTrace(ALICE_REPLY, () => engine.run('s1', 'hi', engineCtx('alice', 'alice', [])))
    await vi.waitFor(() => expect(seen).toEqual([{ trace: ALICE_REPLY, open: 1 }]))
    await vi.waitFor(() => expect(openTraceWork(ALICE_REPLY)).toBe(0))
  })
})

describe('the reply budget (question-budget.ts)', () => {
  it('is asked before every model step with the turn’s trace; the step it calls the last offers no tool call and ends the turn', async () => {
    const REPLY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const executed: string[] = []
    const { complete, seen } = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'ping' } } }, { text: 'Here is what I have so far.' }],
    })
    const asked: Array<{ agentId: string; trace: string }> = []
    const questionBudget: QuestionBudget = {
      beforeStep: async (row, trace) => {
        asked.push({ agentId: row.agentId, trace: trace.groupId })
        return asked.length === 2 ? { reason: 'steps', note: '[harness note] The budget for this question is used up.' } : null
      },
    }
    const deps = harnessDeps(complete, { questionBudget })
    const engine = new DurableLoopEngine({
      harness: {
        conversation: async (input) => (await getDurableHarness(deps)).engineHarness.conversation(input),
        startBackgroundRun: async (input) => (await getDurableHarness(deps)).engineHarness.startBackgroundRun(input),
      },
      instructions: 'You are a test agent.',
    })
    const reply = await runWithTrace(REPLY, () => engine.run('s1', 'echo ping', engineCtx('alice', 'alice', executed)))
    expect(reply).toBe('Here is what I have so far.')
    expect(asked).toEqual([
      { agentId: 'orchestrator', trace: REPLY },
      { agentId: 'orchestrator', trace: REPLY },
    ])
    expect(seen[0]?.toolChoice).toBeUndefined()
    expect(seen[1]?.toolChoice).toBe('none')
    expect(seen[1]?.messages.at(-1)).toEqual({ role: 'system', content: '[harness note] The budget for this question is used up.' })
  })
})

describe('crash-resume (the point of durability)', () => {
  it('a turn whose process was SIGKILLed mid-model-call completes after reopen, from its checkpoint', async () => {
    // 1) A child process starts the turn and dies (SIGKILL) while the model call is in flight.
    await waitInFlight(spawnCrashChild('chat'))

    // 2) This process reopens the same state: the dead owner's lock is stolen, the
    //    pending turn resumes, and its answer lands before the next turn runs.
    const { complete, seen } = scriptedGateway({ alice: [{ text: 'resumed answer' }, { text: 'next answer' }] })
    const index = new FileIndex(join(dir, 'index.json'))
    const mirrored: ResumedChatTurn[] = []
    const deps = harnessDeps(complete, { index, mirrored })
    const engine = new DurableLoopEngine({
      harness: {
      conversation: async (input) => (await getDurableHarness(deps)).engineHarness.conversation(input),
      startBackgroundRun: async (input) => (await getDurableHarness(deps)).engineHarness.startBackgroundRun(input),
    },
      instructions: 'You are a test agent.',
    })
    expect(await engine.run('s1', 'and now?', engineCtx('alice', 'alice', []))).toBe('next answer')
    const resumedCall = JSON.stringify(seen[0]?.messages)
    expect(resumedCall).toContain('crash me') // the interrupted turn was re-run, not lost
    const nextCall = JSON.stringify(seen[1]?.messages)
    expect(nextCall).toContain('resumed answer') // and its answer is part of the history

    // 3) D9: the resumed turn had no live request — its reply is handed to the
    //    chat mirror exactly once (the live 'next answer' is NOT: its request wrote it).
    await vi.waitFor(() => expect(mirrored).toHaveLength(1))
    expect(mirrored[0]).toMatchObject({
      conversationKey: 'orchestrator:s1',
      agentId: 'orchestrator',
      llmUserId: 'alice',
      reply: 'resumed answer',
    })
    expect(mirrored[0]?.answerKey).toMatch(/^\d+:\d+$/)
  }, 120_000)

  it('a BACKGROUND run SIGKILLed mid-run completes after reopen and runs its tool as its recorded principal', async () => {
    const child = spawnCrashChild('background')
    await waitInFlight(child)

    const executed: string[] = []
    const { complete, seen } = scriptedGateway({
      'factory-person': [{ call: { name: 'memory.echo', args: { text: 'after restart' } } }, { text: 'built it' }],
    })
    const index = new FileIndex(join(dir, 'index.json'))
    const box = await getDurableHarness(harnessDeps(complete, { index, runAsPrincipal: recordingExecutor(executed) }))
    await box.harness.waitForIdle(BACKGROUND_CONTEXT)

    expect(executed).toEqual(['factory-person:memory.echo:{"text":"after restart"}'])
    expect(JSON.stringify(seen[0]?.messages)).toContain('build ticket 7') // the interrupted run resumed
    expect(JSON.stringify(seen[1]?.messages)).toContain('factory-person') // the model saw the tool result
    const row = await index.resolveByConversationKey('factory:ticket-7')
    expect(row).toMatchObject({ runPrincipalId: 'factory-person', agentId: 'factory', llmUserId: 'factory-person' })
  }, 120_000)

  it('a CHAT tool call issued after a restart reports our structured not_run (never tool_unavailable)', async () => {
    await waitInFlight(spawnCrashChild('chat-tool'))

    const executed: string[] = []
    const { complete, seen } = scriptedGateway({
      alice: [{ call: { name: 'memory.echo', args: { text: 'after restart' } } }, { text: 'told the owner' }],
    })
    const index = new FileIndex(join(dir, 'index.json'))
    const mirrored: ResumedChatTurn[] = []
    const box = await getDurableHarness(
      harnessDeps(complete, { index, mirrored, runAsPrincipal: recordingExecutor(executed) }),
    )
    await box.harness.waitForIdle(BACKGROUND_CONTEXT)

    expect(executed).toEqual([]) // no live request: nothing runs as anyone
    const toolResult = JSON.stringify(seen[1]?.messages)
    expect(toolResult).toContain('not_run')
    expect(toolResult).toContain('server restart')
    expect(toolResult).not.toContain('is not available') // pi-durable's tool_unavailable text
    await vi.waitFor(() => expect(mirrored).toHaveLength(1))
    expect(mirrored[0]?.reply).toBe('told the owner')
  }, 120_000)
})

function spawnCrashChild(mode: 'chat' | 'chat-tool' | 'background') {
  const child = spawn(
    join(process.cwd(), 'node_modules/.bin/tsx'),
    [join(__dirname, 'test-fixtures/crash-child.ts'), dir, mode],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
  )
  return child
}

async function waitInFlight(child: ReturnType<typeof spawnCrashChild>): Promise<void> {
  let stderr = ''
  child.stderr.on('data', (d) => (stderr += String(d)))
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`child never reached the model call: ${stderr}`)), 60_000)
    child.stdout.on('data', (d) => {
      if (String(d).includes('IN_FLIGHT')) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.on('exit', (code) => reject(new Error(`child exited early (${code}): ${stderr}`)))
  })
  child.removeAllListeners('exit')
  const dead = new Promise((r) => child.on('exit', r))
  child.kill('SIGKILL')
  await dead
}

describe('background runs (software-factory S0)', () => {
  it('records the run person + surface in the index and drives the run to settle, tools as the person (who pays)', async () => {
    const executed: string[] = []
    const { complete, seen } = scriptedGateway({
      bill: [{ call: { name: 'memory.echo', args: { text: 'hi' } } }, { text: 'background done' }],
    })
    const index = new InMemoryDurableConversationIndex()
    const box = await getDurableHarness(harnessDeps(complete, { index, runAsPrincipal: recordingExecutor(executed) }))
    const handle = await box.engineHarness.startBackgroundRun({
      conversationKey: 'factory:item-1',
      agentId: 'factory',
      task: 'assistant.turn',
      personId: 'bill',
      instructions: 'You are the factory.',
      prompt: 'build item 1',
      tools: ECHO_SURFACE,
    })
    expect(handle.conversationKey).toBe('factory:item-1')

    const settled = await box.waitForSubmission(handle.submissionId)
    expect(settled).toEqual({ status: 'done', reply: 'background done' })
    expect(executed).toEqual(['bill:memory.echo:{"text":"hi"}'])
    expect(seen.every((call) => call.userId === 'bill')).toBe(true)
    expect(JSON.stringify(seen[0]?.messages)).toContain('build item 1')
    expect(await index.resolveByConversationKey('factory:item-1')).toMatchObject({
      agentId: 'factory',
      task: 'assistant.turn',
      llmUserId: 'bill',
      runPrincipalId: 'bill',
      piConversationId: handle.conversationId,
      runTools: ECHO_SURFACE,
    })
  })

  it('a conversation key that is already indexed fails loud', async () => {
    const { complete } = scriptedGateway({ bill: [{ text: 'one' }] })
    const box = await getDurableHarness(harnessDeps(complete, { runAsPrincipal: recordingExecutor([]) }))
    const input = {
      conversationKey: 'factory:dup',
      agentId: 'factory',
      task: 'assistant.turn',
      personId: 'bill',
      instructions: 'You are the factory.',
      prompt: 'go',
      tools: [],
    }
    await box.engineHarness.startBackgroundRun(input)
    await expect(box.engineHarness.startBackgroundRun(input)).rejects.toThrow(/already indexed/)
  })

  it('a recorded person who is no longer a member: the tool fails loud naming them, nothing runs as anyone else', async () => {
    const { complete, seen } = scriptedGateway({
      gone: [{ call: { name: 'memory.echo', args: { text: 'x' } } }, { text: 'could not' }],
    })
    const registry = new KernelRegistry()
    const ran: string[] = []
    registry.register({
      name: 'memory.echo',
      module: 'memory',
      summary: 'echo',
      auditClass: 'read',
      inputSchema: z.object({ text: z.string() }),
      permission: { roles: ['member'] },
      handler: async (ctx) => ran.push(ctx.principal.id),
    })
    const runAsPrincipal = createPersonToolExecutor({ registry, people: { personById: async () => null } })
    const box = await getDurableHarness(harnessDeps(complete, { runAsPrincipal }))
    const handle = await box.engineHarness.startBackgroundRun({
      conversationKey: 'factory:orphan',
      agentId: 'factory',
      task: 'assistant.turn',
      personId: 'gone',
      instructions: 'You are the factory.',
      prompt: 'go',
      tools: ECHO_SURFACE,
    })
    expect(await box.waitForSubmission(handle.submissionId)).toEqual({ status: 'done', reply: 'could not' })
    expect(ran).toEqual([])
    const toolResult = JSON.stringify(seen[1]?.messages)
    expect(toolResult).toContain('unknown_principal')
    expect(toolResult).toContain('gone')
  })

  it('a CHAT conversation keeps the rule: a tool call with no live request reports not_run', async () => {
    const executed: string[] = []
    const { complete, seen } = scriptedGateway({
      alice: [{ text: 'first' }, { call: { name: 'memory.echo', args: { text: 'late' } } }, { text: 'ok' }],
    })
    const index = new InMemoryDurableConversationIndex()
    const deps = harnessDeps(complete, { index, runAsPrincipal: recordingExecutor(executed) })
    const engine = new DurableLoopEngine({
      harness: { conversation: async (input) => (await getDurableHarness(deps)).engineHarness.conversation(input), startBackgroundRun: async () => { throw new Error('unused') } },
      instructions: 'You are a test agent.',
    })
    await engine.run('s1', 'one', engineCtx('alice', 'alice', executed))
    // A turn with no live dispatch (what a restart-resumed turn looks like):
    const box = await getDurableHarness(deps)
    const row = await index.resolveByConversationKey('orchestrator:s1')
    const conversation = await box.harness.conversation(Number(row!.piConversationId) as never, BACKGROUND_CONTEXT)
    const submission = await conversation!.submit({ type: 'input', content: 'two' }, BACKGROUND_CONTEXT)
    await submission.wait(BACKGROUND_CONTEXT)
    expect(executed).toEqual([])
    expect(JSON.stringify(seen[2]?.messages)).toContain('not_run')
  })
})

describe('editing the latest turn (board a950ef11: edit a message after stopping, send it again)', () => {
  const turnCtx = (turnId: string, extra: Partial<EngineContext> = {}) =>
    ({ ...engineCtx('alice', 'alice', []), turnId, ...extra }) as EngineContext

  it('the superseded request and its reply leave the model context; the edited request runs on the rest', async () => {
    const { complete, seen } = scriptedGateway({
      alice: [{ text: 'first answer' }, { text: 'second answer' }, { text: 'edited answer' }],
    })
    const { engine } = engineFor(complete)
    await engine.run('s1', 'question one', turnCtx('t1'))
    await engine.run('s1', 'question two', turnCtx('t2'))
    await engine.supersedeTurn('s1', 't2', 't3', turnCtx('t3'))
    expect(await engine.run('s1', 'question two, better', turnCtx('t3'))).toBe('edited answer')
    const context = JSON.stringify(seen[2]?.messages)
    expect(context).toContain('question one')
    expect(context).toContain('first answer')
    expect(context).toContain('question two, better')
    expect(context).not.toContain('"question two"')
    expect(context).not.toContain('second answer')
  })

  it('a turn the person stopped is still running on the server: the edit aborts it first', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { complete: scripted, seen } = scriptedGateway({ alice: [{ text: 'edited answer' }] })
    let entered = false
    const complete: GatewayCompleteFn = async (input) => {
      if (!entered) {
        entered = true
        await gate // the stopped turn's model call does not finish on its own
        throw new Error('the aborted call is never answered')
      }
      return scripted(input)
    }
    const { engine } = engineFor(complete)
    const stopped = engine.run('s1', 'slow question', turnCtx('t1'))
    const stoppedOutcome = stopped.catch((err: unknown) => err)
    await vi.waitFor(() => expect(entered).toBe(true))
    await engine.supersedeTurn('s1', 't1', 't2', turnCtx('t2'))
    expect(await stoppedOutcome).toBeInstanceOf(Error)
    release()
    expect(await engine.run('s1', 'better question', turnCtx('t2'))).toBe('edited answer')
    const context = JSON.stringify(seen[0]?.messages)
    expect(context).toContain('better question')
    expect(context).not.toContain('slow question')
  })

  it('every input of the turn goes (an app-made follow-up included), never the turns before it', async () => {
    const { complete, seen } = scriptedGateway({
      alice: [{ text: 'kept answer' }, { text: 'reply' }, { text: 'follow-up reply' }, { text: 'edited answer' }],
    })
    const { engine } = engineFor(complete)
    await engine.run('s1', 'kept question', turnCtx('t1'))
    await engine.run('s1', 'asked', turnCtx('t2'))
    await engine.run('s1', '[observation: a step failed]', turnCtx('t2', { ownerText: '' }))
    await engine.supersedeTurn('s1', 't2', 't3', turnCtx('t3'))
    await engine.run('s1', 'asked again', turnCtx('t3'))
    const context = JSON.stringify(seen[3]?.messages)
    expect(context).toContain('kept question')
    expect(context).toContain('kept answer')
    expect(context).toContain('asked again')
    expect(context).not.toContain('follow-up reply')
    expect(context).not.toContain('[observation: a step failed]')
    expect(context).not.toContain('"asked"')
  })

  it('a turn the transcript does not carry (sent before edits existed, or unknown) is refused loud', async () => {
    const { complete } = scriptedGateway({ alice: [{ text: 'answer' }] })
    const { engine } = engineFor(complete)
    await engine.run('s1', 'untagged question', engineCtx('alice', 'alice', []))
    await expect(engine.supersedeTurn('s1', 'nope', 't2', turnCtx('t2'))).rejects.toMatchObject({
      code: 'turn_not_editable',
    })
  })

  it('history keeps the superseded turn: the run feed shows it, then the edit marker, then the new request', async () => {
    const { complete } = scriptedGateway({ alice: [{ text: 'old answer' }, { text: 'new answer' }] })
    const { engine, index } = engineFor(complete)
    await engine.run('s1', 'old question', turnCtx('t1'))
    await engine.supersedeTurn('s1', 't1', 't2', turnCtx('t2'))
    await engine.run('s1', 'new question', turnCtx('t2'))
    const row = await index.resolveByConversationKey('orchestrator:s1')
    const box = await getDurableHarness(harnessDeps(complete))
    const stream = await box.events(Number(row!.piConversationId))
    const items = projectSnapshot(stream.snapshot).items
    await stream.stop()
    const shown = items.filter((i) => i.kind === 'user_input' || i.kind === 'turn_superseded')
    expect(shown).toEqual([
      { kind: 'user_input', text: 'old question' },
      { kind: 'turn_superseded' },
      { kind: 'user_input', text: 'new question' },
    ])
  })
})
