import type { EngineContext } from '../engine'
import { describe, expect, it } from 'vitest'
import { KernelError } from '../errors'
import { DurableLoopEngine, MAX_TOOL_CALLS_PER_TURN, type DurableBridgeToolSpec, type DurableEngineHarness } from './durable'

/**
 * Assistant cost ÷10 (owner, 2026-12-10): limit retries, track errors. Within one turn the same
 * failing call is not run again, a runaway turn stops at MAX_TOOL_CALLS_PER_TURN, and the tool
 * list reaches the harness in a fixed (name) order — it is part of every request's cached prefix.
 */
function fixture(executeTool: (name: string, input: unknown) => Promise<unknown>, names = ['b.tool', 'a.tool']) {
  let tools: DurableBridgeToolSpec[] = []
  let script: (tools: DurableBridgeToolSpec[]) => Promise<void> = async () => {}
  const harness: DurableEngineHarness = {
    conversation: async (input) => {
      tools = input.tools
      return {
        id: '1',
        submitAndSettle: async () => {
          await script(tools)
          return { status: 'done', reply: 'ok' }
        },
        supersedeTurn: async () => {},
      }
    },
    startBackgroundRun: async () => {
      throw new Error('unused')
    },
  }
  const engine = new DurableLoopEngine({ harness, instructions: 'You are a test agent.' })
  const ctx = {
    agent: { id: 'orchestrator', task: 'assistant.turn' },
    instructions: { kind: 'engine-default' },
    llmUserId: 'u1',
    listTools: () => names.map((name) => ({ name, summary: name, inputJsonSchema: { type: 'object' } })),
    executeTool,
  } as unknown as EngineContext
  return {
    run: async (body: (tools: DurableBridgeToolSpec[]) => Promise<void>) => {
      script = body
      await engine.run('s1', 'hi', ctx)
      return tools
    },
  }
}

describe('durable engine — per-turn tool guards and a stable tool order', () => {
  it('hands the tools to the harness sorted by name', async () => {
    const fx = fixture(async () => ({}), ['web.search', 'ee', 'drive.read', 'brain.wiki_read'])
    const tools = await fx.run(async () => {})
    expect(tools.map((t) => t.name)).toEqual(['brain.wiki_read', 'drive.read', 'ee', 'web.search'])
  })

  it('does not run the same failing call again in the turn; other arguments still run', async () => {
    const calls: unknown[] = []
    const fx = fixture(async (_name, input) => {
      calls.push(input)
      throw new KernelError('invalid_input', 'no such page')
    })
    const results: unknown[] = []
    await fx.run(async (tools) => {
      const tool = tools.find((t) => t.name === 'a.tool')!
      results.push(await tool.execute({ slug: 'x', limit: 1 }))
      // Same arguments in another key order: the same call.
      results.push(await tool.execute({ limit: 1, slug: 'x' }))
      results.push(await tool.execute({ slug: 'y', limit: 1 }))
    })
    expect(calls).toHaveLength(2)
    expect(results[0]).toMatchObject({ status: 'error', code: 'invalid_input' })
    expect(results[1]).toMatchObject({ status: 'error', code: 'repeated_failed_call' })
    expect((results[1] as { message: string }).message).toContain('no such page')
    expect(results[2]).toMatchObject({ status: 'error', code: 'invalid_input' })
  })

  it('a successful call in between (the remediation) lets the failed call run again', async () => {
    let active = false
    const fx = fixture(async (name) => {
      if (name === 'b.tool') {
        active = true
        return { activated: true }
      }
      if (!active) throw new KernelError('module_inactive', 'module off')
      return { ok: true }
    })
    const results: unknown[] = []
    await fx.run(async (tools) => {
      const a = tools.find((t) => t.name === 'a.tool')!
      const b = tools.find((t) => t.name === 'b.tool')!
      results.push(await a.execute({}))
      results.push(await b.execute({}))
      results.push(await a.execute({}))
    })
    expect(results[0]).toMatchObject({ status: 'error', code: 'module_inactive' })
    expect(results[2]).toEqual({ ok: true })
  })

  it('stops running tools once the turn used its budget', async () => {
    let ran = 0
    const fx = fixture(async () => {
      ran++
      return { ok: true }
    })
    let last: unknown
    await fx.run(async (tools) => {
      const tool = tools.find((t) => t.name === 'a.tool')!
      for (let i = 0; i <= MAX_TOOL_CALLS_PER_TURN; i++) last = await tool.execute({ i })
    })
    expect(ran).toBe(MAX_TOOL_CALLS_PER_TURN)
    expect(last).toMatchObject({ status: 'error', code: 'turn_tool_budget_used' })
  })
})
