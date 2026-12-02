import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LightningDeckError, validateLightningDeck, writeLightningDeck } from './deck'
import type { LightningPlanItem } from './plan'

const { llm } = vi.hoisted(() => ({ llm: vi.fn() }))
vi.mock('$lib/server/llm/llm-client', () => ({ llmChatCompletion: llm }))

const NOW = new Date('2026-12-03T10:00:00Z')
const plan: LightningPlanItem[] = [
  { ref: 't:a', kind: 'do', task: { thoughtId: 'a', title: 'Send form', createdAt: '2026-11-20T00:00:00Z', project: { id: 'p1', label: 'Tax' } } },
  { ref: 'p:p2', kind: 'unblock', project: { id: 'p2', label: 'Sewer', targetDate: null } },
]
const good = {
  cards: [
    { ref: 't:a', text: 'Send the signed form.', why: 'Captured 13 days ago.' },
    { ref: 'p:p2', text: 'Sewer has no next step. Book the site visit?', why: 'Nothing left to do.', suggestedStep: 'Book the site visit' },
  ],
}
const reply = (v: unknown) => ({ choices: [{ message: { content: JSON.stringify(v) } }] })

describe('validateLightningDeck', () => {
  it('returns the words per ref, suggestedStep only for unblock', () => {
    const words = validateLightningDeck(good, plan)
    expect(words.get('t:a')).toEqual({ text: 'Send the signed form.', why: 'Captured 13 days ago.', suggestedStep: null })
    expect(words.get('p:p2')?.suggestedStep).toBe('Book the site visit')
  })

  it.each([
    ['an unknown ref', { cards: [...good.cards, { ref: 't:ghost', text: 'x', why: 'y' }] }],
    ['a missing card', { cards: [good.cards[0]] }],
    ['a duplicate', { cards: [...good.cards, good.cards[0]] }],
    ['unblock without suggestedStep', { cards: [good.cards[0], { ...good.cards[1], suggestedStep: '' }] }],
    ['too long text', { cards: [{ ...good.cards[0], text: 'x'.repeat(141) }, good.cards[1]] }],
    ['no cards array', {}],
  ])('rejects %s', (_label, raw) => {
    expect(() => validateLightningDeck(raw, plan)).toThrow(LightningDeckError)
  })
})

describe('writeLightningDeck', () => {
  beforeEach(() => llm.mockReset())

  it('calls the gateway with its own cost task and returns the validated words', async () => {
    llm.mockResolvedValue(reply(good))
    const words = await writeLightningDeck('u1', plan, NOW)
    expect(words.size).toBe(2)
    expect(llm).toHaveBeenCalledWith(expect.objectContaining({ task: 'brain.lightning_deck', contentOrigin: 'memory' }))
  })

  it('retries a breach and gives up loud after 3 attempts', async () => {
    llm.mockResolvedValue(reply({ cards: [] }))
    await expect(writeLightningDeck('u1', plan, NOW)).rejects.toThrow(LightningDeckError)
    expect(llm).toHaveBeenCalledTimes(3)
  })

  it('succeeds on a later attempt', async () => {
    llm.mockResolvedValueOnce(reply({ cards: [] })).mockResolvedValueOnce(reply(good))
    await expect(writeLightningDeck('u1', plan, NOW)).resolves.toHaveProperty('size', 2)
  })

})
