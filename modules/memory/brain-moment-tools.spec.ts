import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { createBrainMomentTools } from './brain-moment-tools'

const ctx = {} as ToolContext
const card = {
  state: 'card' as const,
  remaining: 0,
  card: { id: '11111111-1111-4111-8111-111111111111', kind: 'sort' as const, text: 'Still open?', why: 'Old', suggestedStep: null, answers: ['done' as const], task: null, project: null },
}

function tools(over: Parameters<typeof createBrainMomentTools>[0] = {}) {
  const deps = {
    writerOf: vi.fn(async () => ({ kind: 'self' as const, userId: 'u1' })),
    patterns: vi.fn(async () => ({ status: 'empty' as const, day: '2026-12-03', windowDays: 21 })),
    lightningNext: vi.fn(async () => card),
    lightningAnswer: vi.fn(async () => ({ state: 'clear' as const })),
    ...over,
  }
  const byName = Object.fromEntries(createBrainMomentTools(deps).map((t) => [t.name, t]))
  return { deps, byName }
}

describe('brain moment tools', () => {
  it('registers the three tools with their output schemas', () => {
    const { byName } = tools()
    expect(Object.keys(byName)).toEqual(['memory.patterns', 'memory.lightning_next', 'memory.lightning_answer'])
    expect(byName['memory.patterns'].auditClass).toBe('read')
    expect(byName['memory.lightning_answer'].auditClass).toBe('mutate')
    expect(byName['memory.lightning_next'].outputSchema?.parse(card)).toEqual(card)
  })

  it('reads patterns and the card for the person the tool acts for', async () => {
    const { deps, byName } = tools()
    await expect(byName['memory.patterns'].handler(ctx, {})).resolves.toMatchObject({ status: 'empty' })
    expect(deps.patterns).toHaveBeenCalledWith('u1')
    await expect(byName['memory.lightning_next'].handler(ctx, {})).resolves.toEqual(card)
  })

  it('passes a validated answer through and refuses an unknown one', async () => {
    const { deps, byName } = tools()
    await byName['memory.lightning_answer'].handler(ctx, { card_id: card.card.id, answer: 'done' })
    expect(deps.lightningAnswer).toHaveBeenCalledWith({ kind: 'self', userId: 'u1' }, { cardId: card.card.id, answer: 'done' })
    await expect(byName['memory.lightning_answer'].handler(ctx, { card_id: card.card.id, answer: 'vibes' })).rejects.toThrow()
    await expect(byName['memory.lightning_answer'].handler(ctx, { card_id: 'nope', answer: 'done' })).rejects.toThrow()
  })

  it('fails loud when it works for no one', async () => {
    const { byName } = tools({ writerOf: vi.fn(async () => null) })
    await expect(byName['memory.patterns'].handler(ctx, {})).rejects.toThrow()
  })
})
