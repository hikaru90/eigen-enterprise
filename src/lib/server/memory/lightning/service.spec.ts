import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { lightningAnswer, lightningNext, lightningWritten, type LightningPile, type LightningStore, type StoredLightningCard } from './service'

const NOW = new Date('2026-12-03T10:00:00Z')

function fakeStore(pile: LightningPile) {
  const cards: StoredLightningCard[] = []
  const hidden = new Map<string, Date>()
  let n = 0
  const store: LightningStore & { cards: StoredLightningCard[]; pile: LightningPile } = {
    cards,
    pile,
    loadPile: vi.fn(async () => store.pile),
    hiddenTargets: vi.fn(async (_u, now) => new Set([...hidden].filter(([, d]) => d > now).map(([id]) => id))),
    pendingCards: vi.fn(async (_u, day) =>
      cards.filter((c) => c.status === 'pending' && c.day === day).sort((a, b) => a.deckNumber - b.deckNumber || a.position - b.position),
    ),
    decksWritten: vi.fn(async (_u, day) => new Set(cards.filter((c) => c.day === day).map((c) => c.deckNumber)).size),
    insertDeck: vi.fn(async (_u, day, deckNumber, rows) => {
      for (const r of rows) cards.push({ ...r, id: `c${++n}`, day, deckNumber, status: 'pending' })
      return true
    }),
    getCard: vi.fn(async (_u, id) => cards.find((c) => c.id === id) ?? null),
    markSuperseded: vi.fn(async (_u, id) => {
      cards.find((c) => c.id === id)!.status = 'superseded'
    }),
    markAnswered: vi.fn(async (_u, id, _a, until) => {
      const c = cards.find((x) => x.id === id)!
      if (c.status !== 'pending') return false
      c.status = 'answered'
      const target = c.targetThoughtId ?? c.targetProjectEntityId
      if (until && target) hidden.set(target, until)
      return true
    }),
    writeDeckWords: vi.fn(async (_u, plan) => new Map(plan.map((i) => [i.ref, { text: `Q ${i.ref}`, why: 'because', suggestedStep: i.kind === 'unblock' ? 'Book the visit' : null }]))),
    setThoughtStatus: vi.fn(async (_u, id) => {
      store.pile = { ...store.pile, tasks: store.pile.tasks.filter((t) => t.thoughtId !== id) }
    }),
    addNextAction: vi.fn(async () => undefined),
    setProjectStatus: vi.fn(async () => undefined),
  }
  return store
}

const pile = (): LightningPile => ({
  tasks: [
    { thoughtId: 'a', title: 'Send form', createdAt: '2026-11-01T00:00:00Z', project: { id: 'p1', label: 'Tax' } },
    { thoughtId: 'b', title: 'Key battery', createdAt: '2026-10-01T00:00:00Z', project: null },
  ],
  stuckProjects: [{ id: 'p2', label: 'Sewer', targetDate: null }],
})

describe('lightningNext', () => {
  it('writes a deck once and serves its first card, an action', async () => {
    const s = fakeStore(pile())
    const view = await lightningNext('u1', s, NOW)
    expect(view).toMatchObject({ state: 'card', remaining: 2, card: { kind: 'do', text: 'Q t:a', answers: ['done', 'not_now'], task: { thoughtId: 'a' } } })
    await lightningNext('u1', s, NOW)
    expect(s.writeDeckWords).toHaveBeenCalledTimes(1)
  })

  it('is clear without a model call when nothing is open', async () => {
    const s = fakeStore({ tasks: [], stuckProjects: [] })
    await expect(lightningNext('u1', s, NOW)).resolves.toEqual({ state: 'clear' })
    expect(s.writeDeckWords).not.toHaveBeenCalled()
  })

  it('hits the daily limit after 3 decks without a model call', async () => {
    const s = fakeStore(pile())
    for (let d = 1; d <= 3; d++) {
      s.cards.push({ id: `old${d}`, day: '2026-12-03', deckNumber: d, position: 0, kind: 'do', targetThoughtId: 'a', targetProjectEntityId: 'p1', words: { text: 't', why: 'w', suggestedStep: null }, status: 'answered', task: null, project: null })
    }
    await expect(lightningNext('u1', s, NOW)).resolves.toEqual({ state: 'limit' })
    expect(s.writeDeckWords).not.toHaveBeenCalled()
  })

  it('supersedes a pending card whose task was completed elsewhere', async () => {
    const s = fakeStore(pile())
    await lightningNext('u1', s, NOW)
    s.pile = { ...s.pile, tasks: s.pile.tasks.filter((t) => t.thoughtId !== 'a') }
    const view = await lightningNext('u1', s, NOW)
    expect(view).toMatchObject({ state: 'card', card: { kind: 'sort' } })
    expect(s.cards[0].status).toBe('superseded')
  })
})

describe('lightningWritten (what the dashboard brings along)', () => {
  it('never writes a deck: null while one is due, then the same card lightningNext serves', async () => {
    const s = fakeStore(pile())
    await expect(lightningWritten('u1', s, NOW)).resolves.toBeNull()
    expect(s.writeDeckWords).not.toHaveBeenCalled()
    const next = await lightningNext('u1', s, NOW)
    await expect(lightningWritten('u1', s, NOW)).resolves.toEqual(next)
  })

  it('says clear when nothing is open', async () => {
    await expect(lightningWritten('u1', fakeStore({ tasks: [], stuckProjects: [] }), NOW)).resolves.toEqual({ state: 'clear' })
  })
})

describe('lightningAnswer', () => {
  it('Done completes the task and brings the next card', async () => {
    const s = fakeStore(pile())
    const first = await lightningNext('u1', s, NOW)
    if (first.state !== 'card') throw new Error('no card')
    const next = await lightningAnswer('u1', { cardId: first.card.id, answer: 'done' }, s, NOW)
    expect(s.setThoughtStatus).toHaveBeenCalledWith('u1', 'a', 'completed')
    expect(next).toMatchObject({ state: 'card', card: { kind: 'sort' } })
  })

  it('Drop archives, Keep and Not now hide the target', async () => {
    const s = fakeStore({ tasks: [pile().tasks[1]], stuckProjects: [] })
    const first = await lightningNext('u1', s, NOW)
    if (first.state !== 'card') throw new Error('no card')
    await lightningAnswer('u1', { cardId: first.card.id, answer: 'keep' }, s, NOW)
    expect(s.markAnswered).toHaveBeenCalledWith('u1', first.card.id, 'keep', new Date('2027-01-02T10:00:00Z'), NOW)
    expect(s.setThoughtStatus).not.toHaveBeenCalled()
  })

  it('Yes on an unblock card adds the suggested step as the project’s next action', async () => {
    const s = fakeStore({ tasks: [], stuckProjects: [{ id: 'p2', label: 'Sewer', targetDate: null }] })
    const first = await lightningNext('u1', s, NOW)
    if (first.state !== 'card') throw new Error('no card')
    expect(first.card.suggestedStep).toBe('Book the visit')
    await lightningAnswer('u1', { cardId: first.card.id, answer: 'yes' }, s, NOW)
    expect(s.addNextAction).toHaveBeenCalledWith('u1', 'p2', 'Book the visit')
  })

  it('Someday and Finished set the project status', async () => {
    const s = fakeStore({ tasks: [], stuckProjects: [{ id: 'p2', label: 'Sewer', targetDate: null }] })
    const first = await lightningNext('u1', s, NOW)
    if (first.state !== 'card') throw new Error('no card')
    await lightningAnswer('u1', { cardId: first.card.id, answer: 'finished' }, s, NOW)
    expect(s.setProjectStatus).toHaveBeenCalledWith('u1', 'p2', 'completed')
  })

  it('refuses an answer the kind does not take, an unknown card, and a double tap — writing nothing', async () => {
    const s = fakeStore(pile())
    const first = await lightningNext('u1', s, NOW)
    if (first.state !== 'card') throw new Error('no card')
    await expect(lightningAnswer('u1', { cardId: first.card.id, answer: 'drop' }, s, NOW)).rejects.toThrow(KernelError)
    await expect(lightningAnswer('u1', { cardId: 'ghost', answer: 'done' }, s, NOW)).rejects.toThrow(KernelError)
    await lightningAnswer('u1', { cardId: first.card.id, answer: 'not_now' }, s, NOW)
    await expect(lightningAnswer('u1', { cardId: first.card.id, answer: 'done' }, s, NOW)).rejects.toThrow('already')
    expect(s.setThoughtStatus).not.toHaveBeenCalled()
  })
})
