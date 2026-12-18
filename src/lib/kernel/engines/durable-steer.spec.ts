import type { EngineContext } from '../engine'
import { describe, expect, it } from 'vitest'
import { DurableLoopEngine, DurableRunError, type DurableEngineHarness, type SettledDurableTurn } from './durable'

/** Wish: steer the chat while it works — a message sent during a turn goes into that turn. */
function engineSettling(settled: SettledDurableTurn, inputs: Array<Record<string, unknown> | undefined>) {
  const harness: DurableEngineHarness = {
    conversation: async () => ({
      id: '1',
      submitAndSettle: async (_content, input) => {
        inputs.push(input)
        return settled
      },
      supersedeTurn: async () => {},
    }),
    startBackgroundRun: async () => {
      throw new Error('unused')
    },
  }
  return new DurableLoopEngine({ harness, instructions: 'You are a test agent.' })
}

function context(extra: Partial<EngineContext> = {}): EngineContext {
  return {
    agent: { id: 'orchestrator', task: 'assistant.turn' },
    instructions: { kind: 'engine-default' },
    llmUserId: 'alice',
    listTools: () => [],
    executeTool: async () => ({}),
    ...extra,
  } as unknown as EngineContext
}

describe('DurableLoopEngine steering', () => {
  it('submits a steering input as steer and reports when it joined the running turn', async () => {
    const inputs: Array<Record<string, unknown> | undefined> = []
    const engine = engineSettling({ status: 'joined' }, inputs)
    let joined = 0
    const reply = await engine.run('s1', 'use the 2025 numbers instead', context({
      turnId: 'm-2',
      steer: { onJoined: () => (joined += 1) },
    }))
    expect(reply).toBe('')
    expect(joined).toBe(1)
    expect(inputs).toEqual([{ turnId: 'm-2', steer: true }])
  })

  it('answers a steering input that ran as a turn of its own with its reply', async () => {
    const inputs: Array<Record<string, unknown> | undefined> = []
    const engine = engineSettling({ status: 'done', reply: 'Done.' }, inputs)
    let joined = 0
    const reply = await engine.run('s1', 'and also X', context({ steer: { onJoined: () => (joined += 1) } }))
    expect(reply).toBe('Done.')
    expect(joined).toBe(0)
  })

  it('submits an ordinary turn without steer', async () => {
    const inputs: Array<Record<string, unknown> | undefined> = []
    const engine = engineSettling({ status: 'done', reply: 'Hi!' }, inputs)
    await engine.run('s1', 'hi', context())
    expect(inputs).toEqual([{}])
  })

  it('fails loud when an input that did not steer settles as joined', async () => {
    const engine = engineSettling({ status: 'joined' }, [])
    await expect(engine.run('s1', 'hi', context())).rejects.toBeInstanceOf(DurableRunError)
  })
})
