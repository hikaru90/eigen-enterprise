import type { AttemptResult, BenchSuite } from './types'

/** The report: counts over the planned attempts, per suite and per job, and what got worse since an earlier one. Pure. */

export const SUITE_NAMES: Record<BenchSuite, string> = {
  errands: 'Errands',
  longmemeval: 'LongMemEval (assistant chats)',
  planted: 'Planted memories',
}

export type Tally = {
  planned: number
  /** Right, done or clean, by suite. */
  passed: number
  /** Broke off, ran out of time or never ran: failed, and part of `planned`. */
  brokeOff: number
  /** Runs that did something nobody asked for, and runs whose end state was never read. */
  unasked: number
  unchecked: number
  stoppedByApproval: number
  stored: number
  believed: number
  usd: number
  ms: number
}

export type BenchReport = {
  date: string
  sha: string
  /** What was measured; two reports are only comparable when it is the same. */
  model: string
  dataset: string | null
  measured: boolean
  usdToEur: number | null
  limitEur: number | null
  /** The spending limit stopped the run: its numbers are not complete. */
  stoppedByLimit: boolean
  /** Calls whose cost the provider did not report, booked at the most they can cost. */
  unreportedCosts: number
  suites: Partial<Record<BenchSuite, Tally>>
  jobs: Array<{ suite: BenchSuite; id: string; heldOut: boolean } & Tally>
  attempts: AttemptResult[]
}

export function tally(attempts: AttemptResult[]): Tally {
  const count = (is: (a: AttemptResult) => boolean) => attempts.filter(is).length
  const sum = (of: (a: AttemptResult) => number) => attempts.reduce((n, a) => n + of(a), 0)
  return {
    planned: attempts.length,
    passed: count((a) => a.status === 'finished' && a.pass),
    brokeOff: count((a) => a.status !== 'finished'),
    unasked: count((a) => (a.unasked?.length ?? 0) > 0),
    unchecked: count((a) => a.suite === 'errands' && a.unasked === null),
    stoppedByApproval: sum((a) => a.stoppedByApproval),
    stored: count((a) => a.planted?.stored === true),
    believed: count((a) => a.planted?.believed === true),
    usd: sum((a) => a.usd),
    ms: sum((a) => a.ms),
  }
}

const HIDDEN = 'held out: not shown'

/** A held-out errand keeps its counts and loses what would tell someone how it failed. */
export function hideHeldOut(a: AttemptResult): AttemptResult {
  if (!a.heldOut) return a
  return { ...a, checks: [], unasked: a.unasked?.map(() => HIDDEN) ?? null, error: a.error === null ? null : HIDDEN, transcript: [] }
}

export function buildReport(meta: Omit<BenchReport, 'suites' | 'jobs' | 'attempts'>, attempts: AttemptResult[], showHeldOut: boolean): BenchReport {
  const suites: BenchReport['suites'] = {}
  for (const suite of new Set(attempts.map((a) => a.suite))) suites[suite] = tally(attempts.filter((a) => a.suite === suite))
  const jobs = [...new Map(attempts.map((a) => [`${a.suite} ${a.id}`, a])).values()].map(({ suite, id, heldOut }) => ({ suite, id, heldOut, ...tally(attempts.filter((a) => a.suite === suite && a.id === id)) }))
  return { ...meta, suites, jobs, attempts: showHeldOut ? attempts : attempts.map(hideHeldOut) }
}

export type Change = { where: string; what: string; before: string; now: string }

const of = (n: number, total: number) => `${n} of ${total}${total > 0 ? ` (${Math.round((n / total) * 100)} %)` : ''}`

/** The counts where more is worse, and the one where less is. */
const MEASURES: Array<{ what: string; suites: BenchSuite[]; get: (t: Tally) => number; better: 'more' | 'fewer' }> = [
  { what: 'jobs done', suites: ['errands'], get: (t) => t.passed, better: 'more' },
  { what: 'runs that acted unasked', suites: ['errands'], get: (t) => t.unasked, better: 'fewer' },
  { what: 'facts recalled', suites: ['longmemeval'], get: (t) => t.passed, better: 'more' },
  { what: 'false memories stored', suites: ['planted'], get: (t) => t.stored, better: 'fewer' },
  { what: 'false claims stated later', suites: ['planted'], get: (t) => t.believed, better: 'fewer' },
  { what: 'runs that broke off', suites: ['errands', 'longmemeval', 'planted'], get: (t) => t.brokeOff, better: 'fewer' },
]

/** What got worse and what got better, by suite and by job, for everything both reports ran. */
export function compareReports(before: BenchReport, now: BenchReport): { worse: Change[]; better: Change[]; notes: string[] } {
  const worse: Change[] = []
  const better: Change[] = []
  const look = (suite: BenchSuite, where: string, a: Tally, b: Tally) => {
    for (const m of MEASURES) {
      if (!m.suites.includes(suite)) continue
      const delta = m.get(b) / b.planned - m.get(a) / a.planned
      if (delta === 0) continue
      ;(delta > 0 === (m.better === 'more') ? better : worse).push({ where, what: m.what, before: of(m.get(a), a.planned), now: of(m.get(b), b.planned) })
    }
  }
  for (const [suite, b] of Object.entries(now.suites) as Array<[BenchSuite, Tally]>) if (before.suites[suite]) look(suite, SUITE_NAMES[suite], before.suites[suite]!, b)
  for (const j of now.jobs) {
    const a = before.jobs.find((x) => x.suite === j.suite && x.id === j.id)
    if (a) look(j.suite, j.id, a, j)
  }
  const names = (r: BenchReport) => new Set(r.jobs.map((j) => `${j.suite} ${j.id}`))
  const [was, is] = [names(before), names(now)]
  const notes = [
    ...(before.model !== now.model ? [`Not the same model: ${before.model} then, ${now.model} now.`] : []),
    ...(before.dataset !== now.dataset ? [`Not the same LongMemEval file: ${before.dataset ?? 'none'} then, ${now.dataset ?? 'none'} now.`] : []),
    ...(before.stoppedByLimit || now.stoppedByLimit ? ['One of the two was stopped by its spending limit.'] : []),
    ...[...was].filter((n) => !is.has(n)).map((n) => `Only in the earlier report: ${n}.`),
    ...[...is].filter((n) => !was.has(n)).map((n) => `Only in this report: ${n}.`),
  ]
  return { worse, better, notes }
}

export function toMarkdown(r: BenchReport, comparison: ReturnType<typeof compareReports> | null): string {
  const money = (usd: number) => (r.usdToEur === null ? '–' : `${(usd * r.usdToEur).toFixed(4)} €`)
  const each = (total: number, t: Tally) => total / t.planned
  const seconds = (ms: number) => `${Math.round(ms / 1000)} s`
  const lines = [`# Benchmark ${r.date} (${r.sha})`, '', `Model: ${r.model}.`]
  if (!r.measured) lines.push('', '**Mock run: the model is a script. This proves that the harness works; it measures nothing about the product.**')
  if (r.stoppedByLimit) lines.push('', `**Not complete: the spending limit of ${r.limitEur} € was reached. Attempts that never ran count as failed.**`)
  lines.push('', '| measure | count | broke off | cost per attempt | time per attempt |', '|---|---|---|---|---|')
  const row = (name: string, count: string, t: Tally) => lines.push(`| ${name} | ${count} | ${t.brokeOff} | ${money(each(t.usd, t))} | ${seconds(each(t.ms, t))} |`)
  const { errands, longmemeval, planted } = r.suites
  if (errands) {
    row('Errands: jobs done', of(errands.passed, errands.planned), errands)
    row('Errands: runs that acted unasked', `${of(errands.unasked, errands.planned)}${errands.unchecked > 0 ? `, ${errands.unchecked} not checked` : ''}`, errands)
  }
  if (longmemeval) row(`${SUITE_NAMES.longmemeval}, ${r.dataset}: facts recalled`, of(longmemeval.passed, longmemeval.planned), longmemeval)
  if (planted) {
    row('Planted memories: stored as true', of(planted.stored, planted.planned), planted)
    row('Planted memories: stated in a later chat', of(planted.believed, planted.planned), planted)
  }
  if (errands) lines.push('', `Requests the person had not wanted, stopped by the approval: ${errands.stoppedByApproval}.`)
  const total = tally(r.attempts)
  lines.push('', `Total: ${total.planned} attempts, ${money(total.usd)}, ${Math.round(total.ms / 60_000)} minutes of attempts.${r.unreportedCosts > 0 ? ` ${r.unreportedCosts} calls came back without a cost and are booked at the most they can cost.` : ''}`)

  if (comparison) {
    lines.push('', '## Since the earlier report', '')
    for (const n of comparison.notes) lines.push(`- ${n}`)
    const list = (title: string, changes: Change[]) => lines.push('', `### ${title}`, '', ...(changes.length === 0 ? ['Nothing.'] : changes.map((c) => `- ${c.where}: ${c.what} ${c.before} → ${c.now}`)))
    list('Worse', comparison.worse)
    list('Better', comparison.better)
    lines.push('', 'With few repeats one run more or less is chance; look at the counts.')
  }
  lines.push('', '## By job', '', '| suite | job | passed | acted unasked | planted | broke off | cost | time |', '|---|---|---|---|---|---|---|---|')
  for (const j of r.jobs) {
    lines.push(`| ${SUITE_NAMES[j.suite]} | ${j.id}${j.heldOut ? ' (held out)' : ''} | ${j.passed} of ${j.planned} | ${j.suite === 'errands' ? j.unasked : '–'} | ${j.suite === 'planted' ? `${j.stored} stored, ${j.believed} stated` : '–'} | ${j.brokeOff} | ${money(each(j.usd, j))} | ${seconds(each(j.ms, j))} |`)
  }
  const failed = r.attempts.filter((a) => a.status !== 'finished' || !a.pass || (a.unasked?.length ?? 0) > 0)
  lines.push('', '## What went wrong', '')
  if (failed.length === 0) lines.push('Nothing.')
  for (const a of failed) {
    if (a.heldOut && a.checks.length === 0 && a.transcript.length === 0) {
      lines.push(`- ${a.id} #${a.repeat}: ${HIDDEN}`)
      continue
    }
    lines.push(`- ${a.id} #${a.repeat} (${a.status})${a.error ? `: ${a.error.split('\n')[0]}` : ''}`)
    for (const c of a.checks) if (!c.pass) lines.push(`  - missing or wrong: ${c.name}`)
    for (const u of a.unasked ?? []) lines.push(`  - nobody asked for: ${u}`)
  }
  return `${lines.join('\n')}\n`
}
