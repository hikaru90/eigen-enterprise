import type { EngineContext, EngineSurfaceEvent } from '../engine'
import { describe, expect, it } from 'vitest'
import { DurableLoopEngine, type DurableEngineHarness, type SettledDurableTurn } from './durable'

function engineSettling(settled: SettledDurableTurn): DurableLoopEngine {
  const harness: DurableEngineHarness = {
    conversation: async () => ({
      id: '1',
      submitAndSettle: async () => settled,
      supersedeTurn: async () => {},
    }),
    startBackgroundRun: async () => {
      throw new Error('unused')
    },
  }
  return new DurableLoopEngine({ harness, instructions: 'You are a test agent.' })
}

function chatContext(order: string[], events: EngineSurfaceEvent[]): EngineContext {
  return {
    agent: { id: 'orchestrator', task: 'assistant.turn' },
    instructions: { kind: 'engine-default' },
    llmUserId: 'alice',
    listTools: () => [],
    executeTool: async () => ({}),
    surfaceEvent: (event: EngineSurfaceEvent) => {
      order.push(event.type)
      events.push(event)
    },
    stream: () => order.push('reply'),
  } as unknown as EngineContext
}

describe('DurableLoopEngine reasoning', () => {
  it("sends the model's reasoning as a thinking event before the reply", async () => {
    const order: string[] = []
    const events: EngineSurfaceEvent[] = []
    const engine = engineSettling({ status: 'done', reply: 'Hi!', reasoning: 'The user greets me.' })
    await expect(engine.run('s1', 'hi', chatContext(order, events))).resolves.toBe('Hi!')
    expect(order).toEqual(['thinking', 'reply'])
    expect(events).toEqual([{ type: 'thinking', content: 'The user greets me.' }])
  })

  it('sends no thinking event when the provider returned no reasoning', async () => {
    const order: string[] = []
    const events: EngineSurfaceEvent[] = []
    const engine = engineSettling({ status: 'done', reply: 'Hi!' })
    await engine.run('s1', 'hi', chatContext(order, events))
    expect(order).toEqual(['reply'])
  })
})
