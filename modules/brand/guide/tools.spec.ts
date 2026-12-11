import type { GuideChat } from './suggest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bindTestHost, TestLlmNotConfiguredError, TestLlmTimeoutError } from 'eigen-sdk/official/test-kernel'
import type { ToolPrincipal } from 'eigen-sdk/official'
import { needsReview, reviewsWanted, statusOf, type Guide } from './progress'
import { questionsOf, type GuideDecide } from './review'
import { STEPS, stepById } from './steps'
import { InMemoryGuideStore } from './store'
import { createBrandGuideTools } from './tools'

// toolError / humanDecisionRequired throw the SDK host's refusal: the test host's (code on the error).
bindTestHost()

const mara = { id: 'mara', kind: 'human', roles: ['admin', 'member'] } as ToolPrincipal
const jo = { id: 'jo', kind: 'human', roles: ['admin', 'member'] } as ToolPrincipal
const brain = { id: 'mara', kind: 'human', roles: ['admin', 'member'], via: 'brain' } as unknown as ToolPrincipal

const START = { name: 'Holm Joinery', route: 'grown', decider: 'mara' }
const KNOWN = { ...START, contributions: ['build kitchens that fit crooked walls'], what: 'We build kitchens.', why: 'We believe old houses deserve kitchens made for them.', customer: 'Couples with old houses', problem: 'have crooked walls' }
const CANVAS = {
  purpose: 'To build kitchens that fit the house, so that old houses stay lived in.',
  vision: 'To be the first name here.',
  values: [{ name: 'Craft', means: 'We repair.', costs: 'Hours.' }, { name: 'Care', means: 'We call back.', costs: 'Evenings.' }, { name: 'Honesty', means: 'We say no.', costs: 'Orders.' }],
  audience: 'Couples with old houses.',
  difference: 'Who measures also builds.',
  proof: [{ text: 'A wall of kitchens' }],
  personality: 'The neighbour who can build anything',
  voice: 'Few words.',
  tagline: 'Built for crooked walls.',
  short: 'We build kitchens.',
  alternatives: [{ name: 'Kitchen studio' }],
}

describe('brand.guide_* tools', () => {
  let store: InMemoryGuideStore
  let decide: ReturnType<typeof vi.fn<GuideDecide>>
  let chat: ReturnType<typeof vi.fn<GuideChat>>
  let verdict: (kind: string, question: string) => string

  const call = async <T = Guide>(name: string, input: unknown, principal: ToolPrincipal = mara): Promise<T> => {
    const tool = createBrandGuideTools({ guides: store, decide, chat, deciders: async () => [{ id: 'mara', name: 'Mara' }, { id: 'jo', name: 'Jo' }] }).find((t) => t.name === `brand.${name}`)!
    return (await tool.handler({ principal, requestId: 'r' } as Parameters<typeof tool.handler>[0], tool.inputSchema.parse(input))) as T
  }
  const decideAll = async (ids: string[]) => {
    for (const step of ids) await call('guide_decide', { step })
  }

  beforeEach(() => {
    store = new InMemoryGuideStore()
    verdict = (kind) => ({ 'brand.guide_answer': 'good', 'brand.guide_fit': 'fits', 'brand.guide_holds': 'holds', 'brand.guide_today': 'keep', 'brand.guide_value': 'not_shown', 'brand.guide_scale': 's4', 'brand.guide_reader': 'both' })[kind]!
    decide = vi.fn<GuideDecide>(async (kind, questions) => questions.map((q) => ({ choice: verdict(kind.id, q.question), confidence: 0.9, distribution: { [verdict(kind.id, q.question)]: 0.9 } })))
    chat = vi.fn<GuideChat>(async () => ({ choices: [{ message: { content: JSON.stringify({ suggestions: ['One.', 'Two.', 'Three.'] }) } }] }))
  })

  it('saves field by field and keeps what it was not given', async () => {
    await call('guide_save', { answers: START })
    const guide = await call('guide_save', { answers: { what: 'We build kitchens.' }, confirmed: { customers: true } }, jo)
    expect(guide.answers).toEqual({ ...START, what: 'We build kitchens.' })
    expect(guide.confirmed).toEqual(['customers'])
    expect((await call('guide_save', { confirmed: { customers: false } })).confirmed).toEqual([])
  })

  it.each([
    [{ answers: { nonsense: 'x' } }, /not a field/],
    [{ answers: { route: 'sideways' } }, /must be one of new, grown, documented/],
    [{ answers: { values: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }, { name: 'e' }, { name: 'f' }] } }, /values/],
    [{ answers: { colours: [{ hex: 'red' }] } }, /colours/],
    [{}, /Nothing to save/],
  ])('refuses %j', async (input, message) => {
    await expect(call('guide_save', input)).rejects.toThrow(message)
  })

  it('names only the owner or an admin as the decider', async () => {
    await expect(call('guide_save', { answers: { decider: 'stranger' } })).rejects.toThrow(/owner or an admin/)
  })

  it('lets only the decider decide, and never an assistant acting for them', async () => {
    await call('guide_save', { answers: KNOWN })
    await call('guide_decide', { step: 'start' }, jo)
    await expect(call('guide_decide', { step: 'customers' }, jo)).rejects.toThrow(/Mara decides/)
    await expect(call('guide_decide', { step: 'customers' }, brain)).rejects.toThrow(/own click/)
    await expect(call('guide_decide', { step: 'golden' })).rejects.toThrow(/not filled in/) // a thinking page is noted, never decided
    const guide = await call('guide_decide', { step: 'customers' })
    expect(statusOf(guide, stepById('customers'))).toBe('decided')
    expect(statusOf(guide, stepById('golden'))).toBe('noted')
    expect(store.history.at(-1)).toMatchObject({ stepId: 'customers', by: 'mara', answers: { customer: 'Couples with old houses' } })
  })

  it('counts a decision as an assumption until its test holds: the model for a text, the person for a fact', async () => {
    await call('guide_save', { answers: { ...KNOWN, ...CANVAS } })
    await call('guide_decide', { step: 'purpose' })
    expect((await store.open())!.decisions.purpose!.tested).toBe(false)
    await call('guide_review', { step: 'purpose' })
    expect((await call('guide_decide', { step: 'purpose' })).decisions.purpose!.tested).toBe(true)

    await call('guide_review', { step: 'customers' })
    expect((await call('guide_decide', { step: 'customers' })).decisions.customers!.tested).toBe(false)
    await call('guide_save', { confirmed: { customers: true } })
    expect((await call('guide_decide', { step: 'customers' })).decisions.customers!.tested).toBe(true)
  })

  it('puts the steps that rest on a changed answer in question, and asks the model whether they still hold', async () => {
    await call('guide_save', { answers: { ...KNOWN, ...CANVAS } })
    await decideAll(['purpose', 'vision'])
    const guide = await call('guide_save', { answers: { why: 'We believe hotels need kitchens too.' } })
    expect(['purpose', 'vision'].map((id) => statusOf(guide, stepById(id)))).toEqual(['again', 'decided'])
    verdict = (kind) => (kind === 'brand.guide_holds' ? 'rewrite' : 'good')
    expect((await call('guide_review', { step: 'purpose' })).reviews['holds:purpose']!.verdict).toBe('rewrite')
  })

  it('keeps the look and the use locked until the canvas is approved', async () => {
    await call('guide_save', { answers: { ...KNOWN, ...CANVAS, idea: 'The crooked line' } })
    await expect(call('guide_decide', { step: 'idea' })).rejects.toThrow(/canvas is approved/)
    await expect(call('guide_decide', { step: 'canvas' })).rejects.toThrow(/not filled in/)
    await decideAll(['purpose', 'vision', 'values', 'audience', 'difference', 'proof', 'personality', 'voice', 'messages', 'canvas', 'idea'])
    expect(statusOf((await store.open())!, stepById('idea'))).toBe('decided')
  })

  it('asks the decision model once about a text, again only after it changed', async () => {
    await call('guide_save', { answers: { ...KNOWN, ...CANVAS, candidates: [{ text: 'Built for crooked walls.' }, { text: 'Kitchens for old houses.' }] } })
    await call('guide_review', { step: 'messages' })
    expect(decide).toHaveBeenCalledTimes(1)
    expect(decide.mock.calls[0]![1]).toHaveLength(3) // the tagline and both ideas, in one call
    await call('guide_review', { step: 'messages' })
    expect(decide).toHaveBeenCalledTimes(1)
    await call('guide_save', { answers: { tagline: 'Straight kitchens.' } })
    await call('guide_review', { step: 'messages' })
    expect(decide.mock.calls[1]![1]).toHaveLength(1)
  })

  it('wants exactly the reviews the page waits for, in every step', async () => {
    await call('guide_save', {
      answers: { ...KNOWN, ...CANVAS, readers: [{ who: 'Ana', for: 'old houses', different: 'one person' }, { who: 'Ben' }], candidates: [{ text: 'A' }], directions: [{ text: 'B' }], idea: 'B', images: 'Real kitchens' },
      today: { purpose: { text: 'Quality since 1987', verdict: '' } },
    })
    await decideAll(['purpose'])
    const guide = await call('guide_save', { answers: { customer: 'Hotels' } })
    for (const step of STEPS) expect(questionsOf(guide, step).map((q) => [q.key, q.about]), step.id).toEqual(reviewsWanted(guide, step).map((w) => [w.key, w.about]))
    const canvas = await call('guide_review', { step: 'canvas' })
    expect(needsReview(canvas, stepById('canvas'))).toBe(false)
  })

  it('suggests texts the language model wrote and the decision model judged, good ones first', async () => {
    await call('guide_save', { answers: KNOWN })
    verdict = (_kind, question) => (question.includes('Two.') ? 'good' : 'generic')
    const out = await call<{ texts: { text: string; verdict: string }[] }>('guide_suggest', { step: 'purpose', locale: 'de' })
    expect(out.texts.map((t) => t.text)).toEqual(['Two.', 'One.', 'Three.'])
    expect(JSON.stringify(chat.mock.calls[0]![0].messages)).toContain('German')
    expect((await store.open())!.answers.purpose).toBeUndefined()
  })

  it('suggests values and voice positions with the decision model alone', async () => {
    await call('guide_save', { answers: { ...KNOWN, personality: 'A neighbour' } })
    verdict = (kind, question) => (kind === 'brand.guide_value' ? (question.includes('Honesty') ? 'shown' : 'not_shown') : 's5')
    expect(await call('guide_suggest', { step: 'valueList' })).toEqual({ values: ['honesty'] })
    expect(chat).not.toHaveBeenCalled()
  })

  it('suggests nothing before the company said what it does, and no proof at all', async () => {
    await call('guide_save', { answers: START })
    await expect(call('guide_suggest', { step: 'purpose' })).rejects.toThrow(/First write What, how, why/)
    await call('guide_save', { answers: KNOWN })
    await expect(call('guide_suggest', { step: 'proof' })).rejects.toThrow(/only you can know/)
  })

  it('says plainly that no AI is set up; writing and deciding go on without it', async () => {
    await call('guide_save', { answers: KNOWN })
    decide.mockRejectedValue(new TestLlmNotConfiguredError('no slot'))
    await expect(call('guide_review', { step: 'customers' })).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('no AI set up') })
    expect((await call('guide_decide', { step: 'customers' })).decisions.customers!.tested).toBe(false)
  })

  it('says plainly that the AI took too long (a timeout is an upstream failure, not a crash)', async () => {
    await call('guide_save', { answers: KNOWN })
    decide.mockRejectedValue(new TestLlmTimeoutError(15_000, 'Decision request'))
    await expect(call('guide_review', { step: 'customers' })).rejects.toMatchObject({ code: 'upstream', message: expect.stringContaining('took too long') })
  })

  it('still takes the retired step id "us" for 1.1 until its deprecation window ends', async () => {
    await call('guide_save', { answers: KNOWN, confirmed: { us: true } })
    expect((await store.open())!.confirmed).toEqual(['golden'])
    await expect(call('guide_decide', { step: 'us' })).rejects.toThrow(/not filled in/)
    expect(stepById('golden').thinking).toBe(true)
  })

  it('starts over without deleting, only by the decider', async () => {
    await call('guide_save', { answers: KNOWN })
    await expect(call('guide_reset', {}, jo)).rejects.toThrow(/Mara decides/)
    await call('guide_reset', {})
    expect(await store.open()).toBeNull()
    expect(store.archived[0]!.answers.name).toBe('Holm Joinery')
  })

  it('stores a picture by what it is, not by what it says it is', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64')
    const { pictureId } = await call<{ pictureId: string }>('guide_picture_add', { mime: 'image/png', dataB64: png })
    expect(await call('guide_picture_get', { pictureId })).toEqual({ mime: 'image/png', dataB64: png })
    await expect(call('guide_picture_add', { mime: 'image/png', dataB64: Buffer.from('<svg/>').toString('base64') })).rejects.toThrow(/not a picture/)
  })

  it('reads as one text in both languages, with what is only an assumption', async () => {
    await call('guide_save', { answers: { ...KNOWN, ...CANVAS } })
    await call('guide_decide', { step: 'purpose' })
    const de = await call<{ guideline: string }>('guide_get', { locale: 'de' })
    expect(de.guideline).toContain('# Holm Joinery')
    expect(de.guideline).toContain('### Zweck (Annahme)')
    expect(de.guideline).toContain('### Vision (noch nicht entschieden)')
    expect((await call<{ guideline: string }>('guide_get', {})).guideline).toContain('## Brand Core')
  })
})
