import { decisionsOf, type DecisionKindSpecFull } from 'eigen-sdk/official'
import { brandContext } from '../context'
import {
  brandGuideAnswer,
  brandGuideFit,
  brandGuideHolds,
  brandGuideReader,
  brandGuideScale,
  brandGuideToday,
  brandGuideValue,
  type GuideQuestion,
} from '../decision-kinds'
import { answerText, candidateTexts, currentReview, readersOf, restsOnChange, reviewAbout, reviewKey, textOf, writtenSoFar, type Guide, type Review } from './progress'
import { FIT_PAIRS, stepById, type Step } from './steps'

/**
 * The decision model's part of the brand process: which closed questions a step raises, laid out
 * from structure, and Jev's answers to the ones it has not answered about this very text yet.
 * No rule here reads meaning, and nothing it says changes what the company wrote.
 */

export type Pick = { choice: string; confidence: number; distribution: Record<string, number> }
/** Asks Jev all questions of one kind about one state (live: pickMany, enforced, billed to `requestedBy`). */
export type GuideDecide = <C extends string>(kind: DecisionKindSpecFull<GuideQuestion, C>, questions: readonly GuideQuestion[], requestedBy: string) => Promise<Pick[]>

const english = (step: Step) => ({
  step: step.title.en,
  question: step.question.en,
  a_good_answer: step.judge?.criterion ?? step.good?.en ?? '',
  ...(step.weak ? { weak_example_of_another_company: step.weak.en } : {}),
  ...(step.better ? { good_examples_of_other_companies: Object.values(step.better).map((e) => e.en) } : {}),
})

const without = (record: Record<string, unknown>, ids: readonly string[]) => Object.fromEntries(Object.entries(record).filter(([k]) => !ids.includes(k)))

/** What Jev reads when it judges texts for a step: the step, and what the company wrote in the steps before. */
export function judgeState(guide: Guide, step: Step): string {
  const own = step.fields.map((f) => f.id)
  return JSON.stringify({ the_step: english(step), the_company_wrote_before: without(writtenSoFar(guide, step.id), own) }, null, 1)
}

type Ask<C extends string = string> = { key: string; about: string; kind: DecisionKindSpecFull<GuideQuestion, C>; q: GuideQuestion }

const answerQuestion = (guide: Guide, step: Step, text: string, log: Record<string, string>): GuideQuestion => ({
  state: judgeState(guide, step),
  question: `# The answer to judge\n${text}`,
  log: { step: step.id, ...log },
})

/** Every closed question this step raises about the guideline as it is now. */
export function questionsOf(guide: Guide, step: Step): Ask[] {
  const asks: Ask[] = []
  const text = answerText(guide, step)
  if (step.judge && text) {
    asks.push({ key: reviewKey.answer(step.id), about: reviewAbout.answer(guide, step), kind: brandGuideAnswer, q: answerQuestion(guide, step, text, { what: 'answer' }) })
  }
  if (step.judge) {
    for (const c of candidateTexts(guide, step)) {
      asks.push({ key: reviewKey.text(step.id, c), about: reviewAbout.text(c), kind: brandGuideAnswer, q: answerQuestion(guide, step, c, { what: 'candidate' }) })
    }
  }
  const today = guide.today[step.id]?.text.trim()
  if (step.today && today) {
    asks.push({
      key: reviewKey.today(step.id),
      about: reviewAbout.today(guide, step),
      kind: brandGuideToday,
      q: { state: judgeState(guide, step), question: `# What the company has today for this step\n${today}`, log: { step: step.id } },
    })
  }
  if (restsOnChange(guide, step) && text) {
    asks.push({
      key: reviewKey.holds(step.id),
      about: reviewAbout.holds(guide, step),
      kind: brandGuideHolds,
      q: { state: judgeState(guide, step), question: `# The answer decided earlier\n${text}`, log: { step: step.id } },
    })
  }
  if (step.check === 'canvas') {
    const state = JSON.stringify({ the_brand: writtenSoFar(guide, 'messages') }, null, 1)
    for (const pair of FIT_PAIRS) {
      const [a, b] = pair.steps.map((id) => ({ title: stepById(id).title.en, text: answerText(guide, stepById(id)) }))
      if (!a!.text || !b!.text) continue
      asks.push({
        key: reviewKey.fit(pair.id),
        about: reviewAbout.fit(guide, pair),
        kind: brandGuideFit,
        q: { state, question: `# ${a!.title}\n${a!.text}\n\n# ${b!.title}\n${b!.text}\n\n${pair.question}`, log: { pair: pair.id } },
      })
    }
    const meant = `# Who the company says it is for\n${textOf(guide, 'audience')}\n\n# What it says is different\n${textOf(guide, 'difference')}`
    for (const r of readersOf(guide)) {
      asks.push({
        key: reviewKey.reader(r),
        about: reviewAbout.reader(guide, r),
        kind: brandGuideReader,
        q: { state: meant, question: `# The reader said it is for\n${r.for || '(nothing)'}\n\n# The reader said this is different\n${r.different || '(nothing)'}`, log: { step: step.id } },
      })
    }
  }
  return asks
}

/** Asks Jev what it has not answered about this text yet; one call per kind and state. Empty when everything is current. */
export async function reviewStep(decide: GuideDecide, guide: Guide, step: Step, requestedBy: string): Promise<Record<string, Review>> {
  const open = questionsOf(guide, step).filter((a) => currentReview(guide, a.key, a.about) === null)
  const unique = [...new Map(open.map((a) => [a.key, a])).values()]
  const calls = new Map<string, Ask[]>()
  for (const a of unique) calls.set(`${a.kind.id}\n${a.q.state}`, [...(calls.get(`${a.kind.id}\n${a.q.state}`) ?? []), a])
  const answered = await Promise.all(
    [...calls.values()].map(async (asks) => {
      const picks = await decide(asks[0]!.kind, asks.map((a) => a.q), requestedBy)
      return asks.map((a, i) => [a.key, { about: a.about, verdict: picks[i]!.choice, confidence: picks[i]!.confidence }] as const)
    }),
  )
  return Object.fromEntries(answered.flat())
}

/** Jev's verdict on texts nobody has put into the guideline yet (the language model's suggestions). */
export async function judgeTexts(decide: GuideDecide, guide: Guide, step: Step, texts: readonly string[], requestedBy: string): Promise<{ text: string; verdict: string }[]> {
  const picks = await decide(brandGuideAnswer, texts.map((t) => answerQuestion(guide, step, t, { what: 'suggestion' })), requestedBy)
  return texts.map((text, i) => ({ text, verdict: picks[i]!.choice }))
}

const SUGGESTED_VALUES = 6

/** The values of the list that show most clearly in what the company wrote; Jev is asked about each one. */
export async function suggestValues(decide: GuideDecide, guide: Guide, requestedBy: string): Promise<string[]> {
  const pool = stepById('valueList').fields.find((f) => f.id === 'valuePool')
  if (pool?.type !== 'circle') throw new Error('The core values page has no list of values.')
  // What was written up to the experiences and feelings (3.1): the values list itself is not read.
  const options = pool.options.filter((o) => !o.legacy)
  const state = JSON.stringify({ the_company_wrote: writtenSoFar(guide, 'feelings') }, null, 1)
  const picks = await decide(brandGuideValue, options.map((o) => ({ state, question: `# The value\n${o.label.en}`, log: { value: o.id } })), requestedBy)
  return options
    .map((o, i) => ({ id: o.id, shown: picks[i]!.choice === 'shown', p: picks[i]!.distribution.shown ?? 0 }))
    .filter((v) => v.shown)
    .sort((a, b) => b.p - a.p)
    .slice(0, SUGGESTED_VALUES)
    .map((v) => v.id)
}

/** Where the voice should sit on each scale, 1 to 6. */
export async function suggestScales(decide: GuideDecide, guide: Guide, requestedBy: string): Promise<Record<string, string>> {
  const scales = stepById('voice').fields.find((f) => f.id === 'scales')
  if (scales?.type !== 'scales') throw new Error('The voice step has no scales.')
  const state = JSON.stringify({ the_company_wrote: without(writtenSoFar(guide, 'voice'), ['scales']) }, null, 1)
  const picks = await decide(brandGuideScale, scales.options.map((o) => ({ state, question: `# The scale\nFrom "${o.a.en}" (first word) to "${o.b.en}" (second word)`, log: { scale: o.id } })), requestedBy)
  return Object.fromEntries(scales.options.map((o, i) => [o.id, picks[i]!.choice.slice(1)]))
}

/** Live: one pickMany call per kind and state; nobody is asked, the answers are advice on the page. */
export const liveGuideDecide: GuideDecide = async (kind, questions, requestedBy) => {
  // The core's decision service (ctx.decisions), with no current judge, as before.
  const results = await decisionsOf(brandContext()).pickMany(kind, questions, { requestedBy, subjectUserId: requestedBy })
  return results.map((r) => {
    if (r.outcome !== 'decided' || r.confidence === null || r.distribution === null) throw new Error(`${kind.id}: the decision model gave no answer (${r.outcome}).`)
    return { choice: r.choice, confidence: r.confidence, distribution: r.distribution }
  })
}
