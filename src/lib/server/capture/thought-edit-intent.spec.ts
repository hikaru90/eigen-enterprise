import { describe, expect, it, vi } from 'vitest'
import {
  EDIT_INTENT_SURE_FROM,
  memoryThoughtEditIntent,
  resolveThoughtEditPlan,
  THOUGHT_EDIT_INTENTS,
  type ThoughtEditIntent,
} from './thought-edit-intent'

const input = { userId: 'u1', currentText: 'Buy milk', editRequest: 'erledigt' }
const answering = (choice: ThoughtEditIntent, confidence = 0.95) => ({ decide: vi.fn(async () => ({ choice, confidence })) })

describe('memory.thought_edit_intent', () => {
  it('is an enforced closed set that asks no one, counted under editing notes', () => {
    expect(memoryThoughtEditIntent).toMatchObject({
      id: 'memory.thought_edit_intent',
      module: 'memory',
      status: 'enforced',
      lowConfidence: 0,
      task: 'memory.apply_thought_edit',
      choices: [...THOUGHT_EDIT_INTENTS],
    })
  })

  it('reads the request and the note, and logs only their lengths', () => {
    expect(memoryThoughtEditIntent.state(input)).toContain('erledigt')
    expect(memoryThoughtEditIntent.state(input)).toContain('Buy milk')
    expect(memoryThoughtEditIntent.logInput(input)).toEqual({ requestChars: 8, textChars: 8 })
  })
})

describe('resolveThoughtEditPlan', () => {
  it.each([
    ['edit_text', { changesText: true, status: null }],
    ['complete', { changesText: false, status: 'completed' }],
    ['reopen', { changesText: false, status: 'open' }],
    ['archive', { changesText: false, status: 'archived' }],
    ['edit_and_complete', { changesText: true, status: 'completed' }],
    ['edit_and_reopen', { changesText: true, status: 'open' }],
    ['edit_and_archive', { changesText: true, status: 'archived' }],
  ] as const)('%s', async (choice, plan) => {
    expect(await resolveThoughtEditPlan(input, answering(choice))).toEqual(plan)
  })

  it('refuses instead of guessing when the answer is unsure', async () => {
    await expect(resolveThoughtEditPlan(input, answering('archive', EDIT_INTENT_SURE_FROM - 0.01))).rejects.toThrow('nothing was changed')
    await expect(resolveThoughtEditPlan(input, answering('edit_text', 0.3))).rejects.toThrow('nothing was changed')
    expect(await resolveThoughtEditPlan(input, answering('archive', EDIT_INTENT_SURE_FROM))).toEqual({ changesText: false, status: 'archived' })
  })

  it('refuses an empty request without asking', async () => {
    const deps = answering('archive')
    await expect(resolveThoughtEditPlan({ ...input, editRequest: '  ' }, deps)).rejects.toThrow('Say what to change')
    expect(deps.decide).not.toHaveBeenCalled()
  })

  it('fails loud when the decision model fails', async () => {
    await expect(resolveThoughtEditPlan(input, { decide: async () => Promise.reject(new Error('timeout')) })).rejects.toThrow('timeout')
  })
})
