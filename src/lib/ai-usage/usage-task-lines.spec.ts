import { describe, expect, it } from 'vitest'
import { usageTaskLines } from './usage'

const amounts = (costUsd: number, calls: number) => ({ costUsd, calls, promptTokens: 0, completionTokens: 0, cachedTokens: 0 })

describe('usageTaskLines (chat usage pill dropdown, wish 2e5c0e37)', () => {
  it('lists every task with calls, most expensive first, named product · task', () => {
    const lines = usageTaskLines({
      products: [
        { id: 'assistant', label: 'Assistant', ...amounts(0.3, 4), tasks: [
          { id: 'assistant.reply', label: 'Replies', ...amounts(0.25, 3) },
          { id: 'assistant.title', label: 'Titles', ...amounts(0.05, 1) },
        ] },
        { id: 'memory', label: 'Memory', ...amounts(0.4, 2), tasks: [
          { id: 'memory.enrich', label: 'Enrichment', ...amounts(0.4, 2) },
          { id: 'memory.idle', label: 'Idle', ...amounts(0, 0) },
        ] },
      ],
    } as never)
    expect(lines.map((l) => [l.label, l.costUsd])).toEqual([
      ['Memory · Enrichment', 0.4],
      ['Assistant · Replies', 0.25],
      ['Assistant · Titles', 0.05],
    ])
  })
})
