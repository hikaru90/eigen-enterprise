import type { GuideApi, GuideChange, Suggested } from './guide-api'
import { SvelteSet } from 'svelte/reactivity'
import type { ShownError } from '$lib/errors/agent-report'
import { brandShownError } from '../routes/brand/brand-errors'
import { answerReview, has, mergeConfirmed, needsReview, rawListOf, rowsOf, testHolds, textOf, type Guide, type Today } from './progress'
import { STEPS, stepById, type Answer, type Kind, type Locale, type Step } from './steps'

/**
 * The guideline on the page: what is on screen is changed at once and saved shortly after, field by
 * field, so a colleague's other fields are never overwritten. The decision model reads what is
 * saved, so every check saves first. What it says comes back with the guideline.
 */

const SAVE_AFTER_MS = 1_200

export class GuideState {
  guide = $state.raw<Guide>(null as unknown as Guide)
  /** The step on screen; null is the framework (the home of Company → Brand). */
  stepId = $state<string | null>(null)
  /** "Show an example": the page shows a worked example of one example company, greyed, where nothing is written yet. */
  example = $state(false)
  /** The example company shown, when the person switched it on the page; else the one chosen at Start. */
  exampleKind = $state<Kind | null>(null)
  /** idle = everything is saved. */
  saving = $state<'idle' | 'waiting' | 'saving' | 'failed'>('idle')
  saveError = $state<ShownError | null>(null)
  /** Steps the decision model is looking at right now. */
  readonly checking = new SvelteSet<string>()
  checkError = $state<ShownError | null>(null)
  suggesting = $state(false)
  suggested = $state.raw<(Suggested & { step: string; sharpen?: boolean }) | null>(null)
  deciding = $state(false)
  /** The step whose weak answer the decider was shown once; the next click decides anyway. */
  warned = $state<string | null>(null)
  actionError = $state<ShownError | null>(null)

  private pending: GuideChange = {}
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private readonly looking: Record<string, { again: boolean; done: Promise<void> } | undefined> = {}

  constructor(
    initial: Guide,
    readonly locale: Locale,
    readonly canEdit: boolean,
    private readonly api: GuideApi,
    initialStep: string | null = null,
  ) {
    this.guide = initial
    this.stepId = initialStep && STEPS.some((s) => s.id === initialStep) ? initialStep : null
  }

  get step(): Step {
    return stepById(this.stepId ?? 'start')
  }
  /** The example company of the guideline (chosen at Start). */
  get kind(): Kind {
    return (textOf(this.guide, 'kind') || 'software') as Kind
  }
  /** The example company the page shows now. */
  get shownKind(): Kind {
    return this.exampleKind ?? this.kind
  }
  get hasHistory(): boolean {
    return ['grown', 'documented'].includes(textOf(this.guide, 'route'))
  }

  // ─── Writing ───

  private change(change: GuideChange): void {
    const g = this.guide
    this.guide = {
      ...g,
      answers: { ...g.answers, ...change.answers },
      today: { ...g.today, ...change.today },
      confirmed: mergeConfirmed(g.confirmed, change.confirmed),
    }
    this.pending = {
      answers: { ...this.pending.answers, ...change.answers },
      today: { ...this.pending.today, ...change.today },
      confirmed: { ...this.pending.confirmed, ...change.confirmed },
    }
    this.warned = null
    this.saving = 'waiting'
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), SAVE_AFTER_MS)
  }

  set(id: string, value: Answer): void {
    this.change({ answers: { [id]: value } })
  }
  setCell(id: string, index: number, column: string, value: string): void {
    const rows = rowsOf(this.guide, id).map((r) => ({ ...r }))
    while (rows.length <= index) rows.push({})
    rows[index]![column] = value
    this.set(id, rows)
  }
  /** One line of a `lines` field; the list keeps one empty line at its end while there is room. */
  setLine(id: string, index: number, value: string): void {
    const lines = [...rawListOf(this.guide, id)]
    while (lines.length <= index) lines.push('')
    lines[index] = value
    this.set(id, lines)
  }
  removeLine(id: string, index: number): void {
    this.set(id, rawListOf(this.guide, id).filter((_, i) => i !== index))
  }
  toggle(id: string, option: string, now: string[], max = Infinity): void {
    if (now.includes(option)) this.set(id, now.filter((o) => o !== option))
    else if (now.length < max) this.set(id, [...now, option])
  }
  setToday(step: Step, patch: Partial<Today>): void {
    const next: Today = { ...(this.guide.today[step.id] ?? { text: '', verdict: '' }), ...patch }
    // Keeping it means it is the answer: taken over when there is none yet (values have their own rows).
    const takeOver = next.verdict === 'keep' && step.today && step.today !== 'values' && !has(this.guide, step.today)
    this.change({ today: { [step.id]: next }, ...(takeOver ? { answers: { [step.today!]: next.text } } : {}) })
  }
  confirm(step: Step, holds: boolean): void {
    this.change({ confirmed: { [step.id]: holds } })
  }

  /** Saves what is waiting; the next change waits for this one, so saves never overtake each other. */
  async flush(leaving = false): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.running) await this.running
    const change = this.pending
    if (![change.answers, change.today, change.confirmed].some((part) => part && Object.keys(part).length > 0)) return
    this.pending = {}
    this.saving = 'saving'
    this.running = this.api
      .save(change, leaving)
      .then((saved) => {
        this.accept(saved)
        this.saveError = null
        this.saving = this.timer ? 'waiting' : 'idle'
      })
      .catch((err: unknown) => {
        // Nothing is lost: what failed goes in front of what was typed since, and the person sees it.
        this.pending = {
          answers: { ...change.answers, ...this.pending.answers },
          today: { ...change.today, ...this.pending.today },
          confirmed: { ...change.confirmed, ...this.pending.confirmed },
        }
        this.saveError = brandShownError(err)
        this.saving = 'failed'
      })
      .finally(() => {
        this.running = null
      })
    await this.running
  }

  /** The server's guideline, with what was typed since still on top. */
  private accept(saved: Guide): void {
    const p = this.pending
    this.guide = {
      ...saved,
      answers: { ...saved.answers, ...p.answers },
      today: { ...saved.today, ...p.today },
      confirmed: mergeConfirmed(saved.confirmed, p.confirmed),
    }
  }

  async addPicture(mime: string, dataB64: string): Promise<string> {
    return this.api.addPicture(mime, dataB64)
  }

  // ─── The two models ───

  /**
   * The decision model looks at a step: what is saved, only what it has not judged yet. Asked again
   * while it is still looking (someone typed on), it looks once more at the newer text; whoever waits
   * for the check waits for that too.
   */
  check(step: Step): Promise<void> {
    const now = this.looking[step.id]
    if (now) {
      now.again = true
      return now.done
    }
    if (!this.canEdit || !needsReview(this.guide, step)) return Promise.resolve()
    const look = { again: false, done: Promise.resolve() }
    look.done = this.look(step, look)
    this.looking[step.id] = look
    return look.done
  }

  private async look(step: Step, look: { again: boolean }): Promise<void> {
    this.checking.add(step.id)
    this.checkError = null
    try {
      do {
        look.again = false
        await this.flush()
        if (this.saving === 'failed') return
        if (needsReview(this.guide, step)) this.accept(await this.api.review(step.id))
      } while (look.again)
    } catch (err) {
      this.checkError = brandShownError(err)
    } finally {
      this.checking.delete(step.id)
      this.looking[step.id] = undefined
    }
  }

  async suggest(step: Step, sharpen = false): Promise<void> {
    this.suggesting = true
    this.suggested = null
    this.actionError = null
    try {
      await this.flush()
      this.suggested = { step: step.id, sharpen, ...(await this.api.suggest(step.id, this.locale, sharpen)) }
      const { scales } = this.suggested
      if (scales) this.set('scales', [{ ...scales, ...rowsOf(this.guide, 'scales')[0] }])
    } catch (err) {
      this.actionError = brandShownError(err)
    } finally {
      this.suggesting = false
    }
  }

  /** Takes a suggestion into its field: as the text, or as one more idea to pick from. */
  take(step: Step, text: string): void {
    if (!step.suggest) return
    const { field, column } = step.suggest
    if (column) {
      const rows = rowsOf(this.guide, field).filter((r) => Object.values(r).some((v) => v.trim() !== ''))
      if (!rows.some((r) => r[column] === text)) this.set(field, [...rows, { [column]: text }])
      const pick = step.fields.find((f) => f.type === 'pick')
      if (pick) this.set(pick.id, text)
    } else this.set(field, text)
    void this.check(step)
  }

  // ─── Deciding ───

  /** Checks first; an answer the decision model finds weak is shown once before it is decided anyway. */
  async decide(step: Step): Promise<boolean> {
    this.deciding = true
    this.actionError = null
    try {
      await this.check(step)
      await this.flush()
      if (this.saving === 'failed') return false
      if (step.judge && this.warned !== step.id && !testHolds(this.guide, step) && answerReview(this.guide, step)?.verdict !== 'good') {
        this.warned = step.id
        return false
      }
      this.accept(await this.api.decide(step.id))
      this.warned = null
      const next = STEPS[STEPS.indexOf(step) + 1]
      if (next) this.stepId = next.id
      return true
    } catch (err) {
      this.actionError = brandShownError(err)
      return false
    } finally {
      this.deciding = false
    }
  }

  async reset(): Promise<void> {
    this.actionError = null
    try {
      await this.flush()
      this.guide = await this.api.reset()
      this.stepId = null
      this.suggested = null
    } catch (err) {
      this.actionError = brandShownError(err)
    }
  }
}
