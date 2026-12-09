import { FIT_PAIRS, STEPS, stepById, type Answer, type Field, type L, type Locale, type PartId, type PillarId, type Row, type Step } from './steps'

/**
 * What the guideline's state means, worked out the same way on the page and in the tools: what is
 * filled, what is decided, what a later change puts in question, and which of the decision
 * model's answers still belong to the text as it is now. Structure only, no model.
 */

export type Today = { text: string; verdict: '' | 'keep' | 'sharpen' | 'replace' }
export type Decision = {
  /** Marks of the step's own answers and of the answers it rests on, at the moment it was decided. */
  own: string
  before: string
  /** Whether its test held then; otherwise the guideline calls it an assumption. */
  tested: boolean
  by: string
  at: string
}
/** One answer of the decision model, with the mark of what it read. */
export type Review = { about: string; verdict: string; confidence: number }

export type Guide = {
  id: string
  answers: Record<string, Answer>
  today: Record<string, Today>
  /** Steps whose test the person says holds (`fact` tests). */
  confirmed: string[]
  decisions: Record<string, Decision>
  reviews: Record<string, Review>
  updatedAt: string
}

/** Someone who can decide on the brand (the owner, an admin). */
export type GuidePerson = { id: string; name: string }

/** noted: a thinking page (○) with its answers written; it is not decided on its own. */
export type StepStatus = 'open' | 'draft' | 'noted' | 'decided' | 'again' | 'locked'

/** What the decision model can say is wrong with an answer; the page has a sentence for each. */
export const FLAWS = ['generic', 'vague', 'several', 'inward', 'off_question'] as const
export type AnswerVerdict = 'good' | (typeof FLAWS)[number]

export const emptyGuide = (id = '', updatedAt = ''): Guide => ({ id, answers: {}, today: {}, confirmed: [], decisions: {}, reviews: {}, updatedAt })

/** The confirmed steps after some were ticked or unticked. */
export const mergeConfirmed = (now: string[], change: Partial<Record<string, boolean>> = {}): string[] =>
  [...now.filter((id) => change[id] !== false), ...Object.keys(change).filter((id) => change[id] && !now.includes(id))]

const rowFilled = (r: Row) => Object.values(r).some((v) => v.trim() !== '')

export const textOf = (g: Guide, id: string): string => {
  const v = g.answers[id]
  return typeof v === 'string' ? v : ''
}
/** Chosen option ids or written lines, empty lines left out. */
export const listOf = (g: Guide, id: string): string[] => rawListOf(g, id).filter((v) => v.trim() !== '')
/** Every line, empty ones included (the form). */
export const rawListOf = (g: Guide, id: string): string[] => {
  const v = g.answers[id]
  return Array.isArray(v) && typeof v[0] === 'string' ? (v as string[]) : []
}
/** Every row, empty ones included (the form). */
export const rowsOf = (g: Guide, id: string): Row[] => {
  const v = g.answers[id]
  return Array.isArray(v) && typeof v[0] === 'object' ? (v as Row[]) : []
}
export const filledRows = (g: Guide, id: string): Row[] => rowsOf(g, id).filter(rowFilled)
export const has = (g: Guide, id: string): boolean => textOf(g, id).trim() !== '' || listOf(g, id).length > 0 || filledRows(g, id).length > 0

/** A short mark of a value: equal values, equal marks (cyrb53; not a secret, not a signature). */
export function mark(value: unknown): string {
  const s = JSON.stringify(value) ?? ''
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** A field's value for a mark: empty rows and key order do not count, so retyping the same changes nothing. */
function plain(g: Guide, id: string): unknown {
  if (filledRows(g, id).length > 0) {
    return filledRows(g, id).map((r) => Object.entries(r).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v !== '').sort(([a], [b]) => (a! < b! ? -1 : 1)))
  }
  if (listOf(g, id).length > 0) return [...listOf(g, id)].sort()
  return textOf(g, id).trim()
}

const counts = (f: Field) => !((f.type === 'chips' || f.type === 'circle') && f.aid)
export const ownMark = (g: Guide, step: Step): string => mark(step.fields.filter(counts).map((f) => plain(g, f.id)))
export const beforeMark = (g: Guide, step: Step): string => mark((step.after ?? []).map((id) => stepById(id).needs.map((n) => plain(g, n))))

/** The look and its use open once the decider approved the canvas (owner: "branding is not looks"). */
export const isLocked = (g: Guide, step: Step): boolean => (step.pillar === 'show' || step.pillar === 'use') && !g.decisions.canvas

export const missingForCanvas = (g: Guide): Step[] => (stepById('canvas').after ?? []).map(stepById).filter((s) => !g.decisions[s.id])

export function isReady(g: Guide, step: Step): boolean {
  if (isLocked(g, step)) return false
  if (step.check === 'canvas') return missingForCanvas(g).length === 0
  if (step.check === 'look') return g.decisions.rules !== undefined
  if (step.thinking) return false
  return step.needs.every((id) => has(g, id) && filledRows(g, id).length >= minToDecide(step, id))
}

/** Filled rows a field needs before its step can be decided (top values: three). */
export function minToDecide(step: Step, fieldId: string): number {
  const f = step.fields.find((x) => x.id === fieldId)
  return f?.type === 'rows' ? (f.minToDecide ?? 0) : 0
}

export function statusOf(g: Guide, step: Step): StepStatus {
  if (isLocked(g, step)) return 'locked'
  if (step.thinking) return step.needs.every((id) => has(g, id)) ? 'noted' : step.fields.some((f) => has(g, f.id)) ? 'draft' : 'open'
  const d = g.decisions[step.id]
  if (d) return d.own === ownMark(g, step) && d.before === beforeMark(g, step) ? 'decided' : 'again'
  return step.fields.some((f) => has(g, f.id)) ? 'draft' : 'open'
}

/** Decided, its own text untouched, but something it rests on changed. */
export const restsOnChange = (g: Guide, step: Step): boolean => {
  const d = g.decisions[step.id]
  return d !== undefined && d.own === ownMark(g, step) && d.before !== beforeMark(g, step)
}

export const nextOpen = (g: Guide): string | null => STEPS.find((s) => !['decided', 'locked', 'noted'].includes(statusOf(g, s)))?.id ?? null
export const isFinished = (g: Guide): boolean => STEPS.every((s) => s.thinking || statusOf(g, s) === 'decided')
export const stepsOf = (pillar: PillarId): Step[] => STEPS.filter((s) => s.pillar === pillar)
export const stepsOfPart = (part: PartId): Step[] => STEPS.filter((s) => s.part === part)
/** Where a part of the framework continues: its first step that is not done yet, else its statement. */
export function partEntry(g: Guide, part: PartId): Step | null {
  const steps = stepsOfPart(part)
  return steps.find((s) => !['decided', 'noted', 'locked'].includes(statusOf(g, s))) ?? steps.at(-1) ?? null
}

// ─── What the decision model is asked about, and whether its answer still holds ───

/** A step's answer as one text. */
export function answerText(g: Guide, step: Step): string {
  return (step.judge?.fields ?? [])
    .map((id) => {
      const rows = filledRows(g, id)
      return rows.length > 0 ? rows.map((r) => Object.values(r).map((v) => v.trim()).filter(Boolean).join(': ')).join('\n') : textOf(g, id).trim()
    })
    .filter(Boolean)
    .join('\n')
}

/** The texts a person can pick from in this step (taglines, visual ideas). */
export function candidateTexts(g: Guide, step: Step): string[] {
  const pick = step.fields.find((f) => f.type === 'pick')
  if (!pick || pick.type !== 'pick') return []
  return [...new Set(filledRows(g, pick.from).map((r) => (r[pick.column] ?? '').trim()).filter(Boolean))]
}

export const reviewKey = {
  answer: (stepId: string) => `answer:${stepId}`,
  text: (stepId: string, text: string) => `text:${stepId}:${mark(text.trim())}`,
  today: (stepId: string) => `today:${stepId}`,
  holds: (stepId: string) => `holds:${stepId}`,
  fit: (pairId: string) => `fit:${pairId}`,
  reader: (row: Row) => `reader:${mark([row.for?.trim() ?? '', row.different?.trim() ?? ''])}`,
}

export const reviewAbout = {
  answer: (g: Guide, step: Step) => mark(answerText(g, step)),
  text: (text: string) => mark(text.trim()),
  today: (g: Guide, step: Step) => mark(g.today[step.id]?.text.trim() ?? ''),
  holds: (g: Guide, step: Step) => mark([ownMark(g, step), beforeMark(g, step)]),
  fit: (g: Guide, pair: (typeof FIT_PAIRS)[number]) => mark(pair.steps.map((id) => answerText(g, stepById(id)))),
  reader: (g: Guide, row: Row) => mark([row.for?.trim() ?? '', row.different?.trim() ?? '', textOf(g, 'audience').trim(), textOf(g, 'difference').trim()]),
}

/** The decision model's answer under `key` if it was about exactly this; null when it has to be asked (again). */
export const currentReview = (g: Guide, key: string, about: string): Review | null => {
  const r = g.reviews[key]
  return r && r.about === about ? r : null
}

export const answerReview = (g: Guide, step: Step): Review | null => currentReview(g, reviewKey.answer(step.id), reviewAbout.answer(g, step))

/** Whether the step's test holds right now: the person's tick for a fact, the model's "good" for a text. */
export function testHolds(g: Guide, step: Step): boolean {
  if (step.check === 'canvas') return filledRows(g, 'readers').length > 0
  if (step.fact && !g.confirmed.includes(step.id)) return false
  return !step.judge || answerReview(g, step)?.verdict === 'good'
}

/** A sentence joined from other answers, or null while one of them is missing. */
export function joined(g: Guide, template: L, locale: Locale): string | null {
  let complete = true
  const out = template[locale].replace(/\{(\w+)\}/g, (_, id: string) => {
    const v = textOf(g, id).trim().replace(/[.]+$/, '')
    if (!v) complete = false
    return v
  })
  return complete ? out : null
}

/** Everything the company wrote before (and in) a step, by field: what both models may build on. */
export function writtenSoFar(g: Guide, upTo?: string): Record<string, unknown> {
  const end = upTo ? STEPS.findIndex((s) => s.id === upTo) : STEPS.length - 1
  const out: Record<string, unknown> = {}
  for (const step of STEPS.slice(0, end + 1)) {
    for (const f of step.fields) {
      if (f.type === 'image' || f.type === 'map' || f.type === 'cards' || f.type === 'member' || !has(g, f.id)) continue
      if (f.type === 'circle' || f.type === 'chips') {
        // What was circled, by its English name: the models read words, not ids.
        out[f.id] = labelsOf(g, f, 'en')
        continue
      }
      const rows = filledRows(g, f.id)
      if (rows.length > 0) {
        const pictures = f.type === 'rows' ? f.columns.filter((c) => c.type === 'image').map((c) => c.id) : []
        out[f.id] = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => v.trim() !== '' && !pictures.includes(k))))
      } else out[f.id] = listOf(g, f.id).length > 0 ? listOf(g, f.id) : textOf(g, f.id).trim()
    }
  }
  return out
}

/** Every key of the decision model's answers this step asks for, with what it would be about now. */
export function reviewsWanted(g: Guide, step: Step): { key: string; about: string }[] {
  const out: { key: string; about: string }[] = []
  if (step.judge && answerText(g, step)) out.push({ key: reviewKey.answer(step.id), about: reviewAbout.answer(g, step) })
  if (step.judge) for (const c of candidateTexts(g, step)) out.push({ key: reviewKey.text(step.id, c), about: reviewAbout.text(c) })
  if (step.today && g.today[step.id]?.text.trim()) out.push({ key: reviewKey.today(step.id), about: reviewAbout.today(g, step) })
  if (restsOnChange(g, step) && answerText(g, step)) out.push({ key: reviewKey.holds(step.id), about: reviewAbout.holds(g, step) })
  if (step.check === 'canvas') {
    for (const pair of FIT_PAIRS) if (pair.steps.every((id) => answerText(g, stepById(id)))) out.push({ key: reviewKey.fit(pair.id), about: reviewAbout.fit(g, pair) })
    for (const r of readersOf(g)) out.push({ key: reviewKey.reader(r), about: reviewAbout.reader(g, r) })
  }
  return out
}

/** Whether the decision model has something to look at in this step it has not judged yet. */
export const needsReview = (g: Guide, step: Step): boolean => reviewsWanted(g, step).some((w) => currentReview(g, w.key, w.about) === null)

/** Readers of the canvas who said something. */
export const readersOf = (g: Guide): Row[] => filledRows(g, 'readers').filter((r) => (r.for ?? '').trim() !== '' || (r.different ?? '').trim() !== '')

/** The circled or chosen options of a field, by name (an option no longer listed keeps its id). */
export function labelsOf(g: Guide, f: Field, locale: Locale): string[] {
  if (f.type !== 'circle' && f.type !== 'chips') return []
  return listOf(g, f.id).map((id) => f.options.find((o) => o.id === id)?.label[locale] ?? id)
}

/** The frame a statement field uses now: the chosen one, else the first. */
export function frameOf(g: Guide, f: Field): { id: string; text: L } | null {
  if ((f.type !== 'text' && f.type !== 'line') || !f.frames?.length) return null
  const chosen = f.frameField ? textOf(g, f.frameField) : ''
  return f.frames.find((fr) => fr.id === chosen) ?? f.frames[0]!
}

/** The blanks of a frame, in the order they appear: {fieldId} tokens. */
export const blanksOf = (template: string): string[] => [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)
