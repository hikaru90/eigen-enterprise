import { beforeEach, describe, expect, it, vi } from 'vitest'

const { loadOntologyMock } = vi.hoisted(() => ({ loadOntologyMock: vi.fn() }))

vi.mock('$lib/server/db', () => ({ getDb: () => ({}) }))
vi.mock('$lib/server/ontology-db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/server/ontology-db')>()),
  loadOntologyForUser: loadOntologyMock,
}))
vi.mock('$lib/server/llm/llm-client', () => ({
  llmChatCompletion: vi.fn(() => {
    throw new Error('the thought category is Clef’s — no LLM call')
  }),
}))

import { decidedCategoryMetadata, resolveThoughtCategory, type ResolveThoughtCategoryDeps } from './classify-thought-category'
import { categoryOffer, memoryThoughtCategory, TASK_CATEGORY_KEY } from './thought-category-kind'

const kinds = [
  { id: 'ek-obs', key: 'observation', name: 'Observation', definition: 'Something noticed', kindType: 'thought_category' as const, active: true },
  { id: 'ek-idea', key: 'idea', name: 'Idea', definition: 'A new idea or strategy', kindType: 'thought_category' as const, active: true },
  { id: 'ek-task', key: 'task', name: 'Task', definition: 'Something to do', kindType: 'thought_category' as const, active: true },
  { id: 'ek-old', key: 'old', name: 'Old', definition: 'Retired', kindType: 'thought_category' as const, active: false },
  { id: 'ek-person', key: 'person', name: 'Person', definition: 'A person', kindType: 'entity_type' as const, active: true },
]

function clef(choice: string, confidence = 0.8): ResolveThoughtCategoryDeps & { decide: ReturnType<typeof vi.fn> } {
  return {
    decide: vi.fn(async () => ({ decisionId: 'dec-1', choice, confidence, distribution: { [choice]: confidence, observation: 1 - confidence } })),
  }
}

describe('memory.thought_category (wish bb238b3f)', () => {
  beforeEach(() => {
    loadOntologyMock.mockResolvedValue({ entityKinds: kinds, entityKindsByKey: new Map(kinds.map((k) => [k.key, k])) })
  })

  it('is a Clef decision kind, enforced, its choices offered per call, logging only the length of the private text', () => {
    expect(memoryThoughtCategory.id).toBe('memory.thought_category')
    expect(memoryThoughtCategory.status).toBe('enforced')
    expect(memoryThoughtCategory.lowConfidence).toBe(0)
    expect(memoryThoughtCategory.logInput({ userId: 'u1', text: 'Lead with security', offered: {} })).toEqual({ textChars: 18 })
  })

  it('never offers task: a note to remember cannot become a to-do', () => {
    const offer = categoryOffer(kinds.filter((k) => k.kindType === 'thought_category' && k.active))
    expect(Object.keys(offer)).toEqual(['idea', 'observation'])
    expect(offer).not.toHaveProperty(TASK_CATEGORY_KEY)
    expect(offer.idea).toBe('Idea: A new idea or strategy')
  })

  it('asks Clef with the person’s active categories but task, and maps its answer to the ontology kind', async () => {
    const deps = clef('idea')
    const out = await resolveThoughtCategory({ userId: 'u1', normalized: 'New sales angle: lead with security' }, deps)
    expect(deps.decide).toHaveBeenCalledWith({
      userId: 'u1',
      text: 'New sales angle: lead with security',
      offered: { idea: 'Idea: A new idea or strategy', observation: 'Observation: Something noticed' },
    })
    expect(out).toEqual({
      key: 'idea',
      ontologyEntityKindId: 'ek-idea',
      confidence: 0.8,
      alternatives: [{ key: 'observation', confidence: expect.closeTo(0.2) }],
      decisionId: 'dec-1',
      offered: ['idea', 'observation'],
    })
  })

  it('fails loud when the answer is not one it offered (no fallback)', async () => {
    await expect(resolveThoughtCategory({ userId: 'u1', normalized: 'x' }, clef('task'))).rejects.toThrow(/not one of the offered/)
  })

  it('a Clef failure fails the capture step loud', async () => {
    const deps = { decide: vi.fn(async () => { throw new Error('clef down') }) }
    await expect(resolveThoughtCategory({ userId: 'u1', normalized: 'x' }, deps)).rejects.toThrow('clef down')
  })

  it('leaves categorySource clef and the decision to label on the thought', () => {
    expect(
      decidedCategoryMetadata({ key: 'idea', ontologyEntityKindId: 'ek-idea', confidence: 0.8, alternatives: [], decisionId: 'dec-1', offered: ['idea', 'observation'] }),
    ).toEqual({ categorySource: 'jev', categoryConfidence: 0.8, categoryAlternatives: [], categoryDecisionId: 'dec-1', categoryOffered: ['idea', 'observation'] })
  })
})
