import { afterEach, describe, expect, it, vi } from 'vitest'
import { turnMemory, type MemorySavedEvent, type TurnProactiveCapture } from './turn-memory'

function setup(proactive: TurnProactiveCapture | null) {
  const emitted: MemorySavedEvent[] = []
  const memory = turnMemory({ proactive, emit: (e) => emitted.push(e), logTag: 'test' })
  return { memory, emitted }
}

const capture = (stepId: string, failed = false) => [
  { type: 'tool.preview' as const, stepId, tool: 'memory.capture_thought', inputSummary: 'raw: Acme renews in March' },
  { type: 'tool.finished' as const, stepId, tool: 'memory.capture_thought', failed, resultSummary: 'thoughtId: t' },
]

afterEach(() => vi.restoreAllMocks())

describe('turnMemory', () => {
  it('a brain memory.capture_thought step that succeeded is a memory.saved line with its summary', () => {
    const { memory, emitted } = setup(null)
    for (const e of capture('s1')) memory.observe(e)
    for (const e of capture('s2', true)) memory.observe(e)
    memory.observe({ type: 'tool.finished', stepId: 's3', tool: 'drive.list', failed: false, resultSummary: null })
    expect(emitted).toEqual([{ type: 'memory.saved', source: 'brain', gist: 'raw: Acme renews in March' }])
  })

  it('settles the proactive capture after the reply, telling it whether the brain saved already', async () => {
    const settle = vi.fn(async (brainCaptured: boolean) => (brainCaptured ? [] : [{ thoughtId: 't-9', gist: 'Acme renews' }, { thoughtId: 't-10', gist: 'Acme is in Kiel' }]))
    const quiet = setup({ settle })
    await quiet.memory.settle()
    expect(settle).toHaveBeenLastCalledWith(false)
    expect(quiet.emitted).toEqual([
      { type: 'memory.saved', source: 'proactive', gist: 'Acme renews', thoughtId: 't-9' },
      { type: 'memory.saved', source: 'proactive', gist: 'Acme is in Kiel', thoughtId: 't-10' },
    ])

    const saved = setup({ settle })
    for (const e of capture('s1')) saved.memory.observe(e)
    await saved.memory.settle()
    expect(settle).toHaveBeenLastCalledWith(true)
    expect(saved.emitted.map((e) => e.source)).toEqual(['brain'])
  })

  it('a failing proactive capture is logged loud and does not throw into the turn', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { memory, emitted } = setup({ settle: async () => Promise.reject(new Error('clef down')) })
    await expect(memory.settle()).resolves.toBeUndefined()
    expect(emitted).toEqual([])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('proactive memory capture failed'), expect.any(Error))
  })
})
