import type { GuideApi } from './guide-api'
import { describe, expect, it, vi } from 'vitest'
import { GuideState } from './guide-state.svelte'
import { answerReview, emptyGuide, reviewAbout, textOf, type Guide } from './progress'
import { stepById } from './steps'

/** The page's state over a server that keeps what it is sent and judges what it holds at that moment. */
function setup(verdictOf: (text: string) => string = () => 'good') {
  let server: Guide = emptyGuide('g')
  const gates: (() => void)[] = []
  let gated = false
  const api: GuideApi = {
    save: vi.fn(async (change) => (server = { ...server, answers: { ...server.answers, ...change.answers }, today: { ...server.today, ...change.today } })),
    review: vi.fn(async (id) => {
      const seen = server
      if (gated) await new Promise<void>((open) => gates.push(open))
      const step = stepById(id)
      const review = { about: reviewAbout.answer(seen, step), verdict: verdictOf(textOf(seen, step.judge!.fields[0]!)), confidence: 0.9 }
      return (server = { ...server, reviews: { ...server.reviews, [`answer:${id}`]: review } })
    }),
    suggest: vi.fn(async () => ({ texts: [{ text: 'Suggested.', verdict: 'good' }] })),
    decide: vi.fn(async (id) => (server = { ...server, decisions: { ...server.decisions, [id]: { own: '', before: '', tested: true, by: 'me', at: '' } } })),
    reset: vi.fn(async () => (server = emptyGuide())),
    addPicture: vi.fn(async () => 'p'),
  }
  return { api, state: new GuideState(server, 'en', true, api), server: () => server, gate: () => (gated = true), release: () => gates.shift()!() }
}
const purpose = stepById('purpose')

describe('GuideState', () => {
  it('saves what was typed as one change', async () => {
    const { state, api, server } = setup()
    state.set('name', 'H')
    state.set('name', 'Holm')
    state.set('what', 'Kitchens')
    await state.flush()
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(server().answers).toEqual({ name: 'Holm', what: 'Kitchens' })
    expect(state.saving).toBe('idle')
  })

  it('loses nothing when saving fails, and sends it with the next try', async () => {
    const { state, api, server } = setup()
    vi.mocked(api.save).mockRejectedValueOnce(new Error('offline'))
    state.set('name', 'Holm')
    await state.flush()
    expect(state.saving).toBe('failed')
    state.set('what', 'Kitchens')
    await state.flush()
    expect(server().answers).toEqual({ name: 'Holm', what: 'Kitchens' })
    expect(state.saveError).toBeNull()
  })

  it('checks the newer text when someone typed on during a check', async () => {
    const { state, api, gate, release } = setup((t) => (t === 'new' ? 'good' : 'generic'))
    gate()
    state.set('purpose', 'old')
    const done = state.check(purpose)
    await vi.waitFor(() => expect(api.review).toHaveBeenCalledTimes(1))
    state.set('purpose', 'new')
    void state.check(purpose)
    release()
    await vi.waitFor(() => expect(api.review).toHaveBeenCalledTimes(2))
    release()
    await done
    expect(textOf(state.guide, 'purpose')).toBe('new')
    expect(answerReview(state.guide, purpose)?.verdict).toBe('good')
  })

  it('shows a weak answer once before it is decided anyway', async () => {
    const { state, api } = setup(() => 'vague')
    state.set('purpose', 'Innovation')
    expect(await state.decide(purpose)).toBe(false)
    expect(api.decide).not.toHaveBeenCalled()
    expect(state.warned).toBe('purpose')
    expect(await state.decide(purpose)).toBe(true)
    expect(state.stepId).toBe('horizon') // the timeline (2.1) comes before the vision statement
  })

  it('can be decided without any AI, after saying so once', async () => {
    const { state, api } = setup()
    vi.mocked(api.review).mockRejectedValue(new Error('no AI'))
    state.set('purpose', 'To build kitchens')
    expect(await state.decide(purpose)).toBe(false)
    expect(state.checkError?.error).toBe('no AI')
    expect(await state.decide(purpose)).toBe(true)
  })

  it('takes a suggestion into the field, or as one more idea that is picked', async () => {
    const { state } = setup()
    state.take(purpose, 'A purpose.')
    state.set('candidates', [{ text: 'Mine' }, {}])
    state.take(stepById('messages'), 'Suggested.')
    expect(textOf(state.guide, 'purpose')).toBe('A purpose.')
    expect(state.guide.answers.candidates).toEqual([{ text: 'Mine' }, { text: 'Suggested.' }])
    expect(textOf(state.guide, 'tagline')).toBe('Suggested.')
  })
})
