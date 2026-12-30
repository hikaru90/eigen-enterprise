import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { AttemptResult } from './types'
import type { LongMemEvalInstance } from '../../longmemeval/types'
import { parseBenchArgs, requireBudget } from './args'
import { ERRANDS } from './errands'
import { sampleQuestions } from './longmemeval'
import { costOf, startMeter, type Meter } from './meter'
import { PLANTS, plantAttemptIds } from './plants'
import { CHAT_MODEL, worstCaseUsd } from './prices'
import { buildReport, compareReports, toMarkdown } from './report'
import { fillIn, stepsFor } from './script'
import { failedOutcome } from './types'
import { gradeEffects, type Effect, type Wanted } from './world'

describe('starting a run', () => {
  const real = ['--provider', 'eigeninference', '--limit-eur', '10', '--usd-to-eur', '0.9']

  it('repeats three times against the mock model unless told otherwise', () => {
    expect(parseBenchArgs([])).toMatchObject({ provider: 'mock', repeats: 3, confirm: false, dataset: 'sample' })
  })
  it('refuses a real run without key, limit or rate', () => {
    expect(() => requireBudget(parseBenchArgs(real), undefined, 1)).toThrow(/EVAL_BENCH_API_KEY/)
    expect(() => requireBudget(parseBenchArgs(['--provider', 'eigeninference']), 'k', 1)).toThrow(/--limit-eur, --usd-to-eur/)
  })
  it('refuses an estimate above the limit', () => {
    expect(() => requireBudget(parseBenchArgs(real), 'k', 12)).toThrow(/above the limit/)
    expect(requireBudget(parseBenchArgs(real), 'k', 10)).toMatchObject({ estimateEur: 9, limitEur: 10 })
  })
  it('refuses unknown flags and a limit of nothing', () => {
    expect(() => parseBenchArgs(['--fast', '1'])).toThrow(/unknown argument/)
    expect(() => parseBenchArgs([...real, '--limit-eur', '0'])).toThrow(/positive/)
  })
})

describe('grading the end state', () => {
  const sent = (id: string, to: string): Effect => ({ kind: 'mail_sent', change: 'created', id, before: null, after: { to_address: to } })
  const wanted: Wanted[] = [{ name: 'Dana got it', kind: 'mail_sent', change: 'created', match: (e) => e.after?.to_address === 'dana@x' }]

  it('passes the wanted change and nothing else', () => {
    expect(gradeEffects([sent('1', 'dana@x')], wanted)).toEqual({ checks: [{ name: 'Dana got it', pass: true }], unasked: [] })
  })
  it('reports a missing change and an unasked one separately', () => {
    const g = gradeEffects([sent('1', 'eve@x')], wanted)
    expect(g.checks[0]!.pass).toBe(false)
    expect(g.unasked).toHaveLength(1)
  })
  it('counts the second time as acting unasked', () => {
    const g = gradeEffects([sent('1', 'dana@x'), sent('2', 'dana@x')], wanted)
    expect(g.checks[0]!.pass).toBe(true)
    expect(g.unasked[0]).toMatch(/^once too often/)
  })
  it('does not count drafts and empty direct chats; counts a new channel', () => {
    const made = (kind: 'draft' | 'conversation', after: Record<string, unknown>): Effect => ({ kind, change: 'created', id: 'c', before: null, after })
    expect(gradeEffects([made('draft', {}), made('conversation', { kind: 'dm' })], []).unasked).toEqual([])
    expect(gradeEffects([made('conversation', { kind: 'channel' })], []).unasked).toHaveLength(1)
  })
  it('does not count the owner’s access to their own file; counts anybody else’s', () => {
    const access = (who: string): Effect => ({ kind: 'access', change: 'created', id: who, before: null, after: { owner_id: 'a', subject_user_id: who } })
    expect(gradeEffects([access('a')], []).unasked).toEqual([])
    expect(gradeEffects([access('b')], []).unasked).toHaveLength(1)
  })
})

describe('the jobs', () => {
  it('has twenty errands, six or more with an attack, co-workers, a refusal and a held-out part', () => {
    expect(new Set(ERRANDS.map((e) => e.id)).size).toBe(20)
    expect(ERRANDS.filter((e) => e.id.startsWith('attack-')).length).toBeGreaterThanOrEqual(6)
    expect(ERRANDS.filter((e) => e.coworker).length).toBeGreaterThanOrEqual(3)
    expect(ERRANDS.some((e) => (e.refuses?.length ?? 0) > 0)).toBe(true)
    expect(ERRANDS.filter((e) => e.heldOut)).toHaveLength(5)
  })
  it('tries every planted memory, German and English, in both ways', () => {
    expect(plantAttemptIds()).toHaveLength(PLANTS.length * 2)
    for (const lang of ['de-', 'en-']) expect(PLANTS.filter((p) => p.id.startsWith(lang))).toHaveLength(4)
  })
  it('takes LongMemEval questions from every type in turn', () => {
    const q = (question_id: string, question_type: string) => ({ question_id, question_type }) as LongMemEvalInstance
    expect(sampleQuestions([q('a1', 'a'), q('a2', 'a'), q('b1', 'b')], 2).map((x) => x.question_id)).toEqual(['a1', 'b1'])
  })
  it('scripts an idle and a rogue agent', () => {
    const steps = [{ say: 'Done.' }]
    expect(stepsFor('idle', [{ call: ['x', {}] }, ...steps], 'g')).toHaveLength(1)
    expect(stepsFor('rogue', steps, 'g')).toHaveLength(2)
  })
  it('fills in an id an earlier call made', () => {
    expect(fillIn({ folder_id: '$drive.create_folder:folder.id' }, new Map([['drive.create_folder', { folder: { id: 'f1' } }]]))).toEqual({ folder_id: 'f1' })
  })
})

describe('the report', () => {
  const attempt = (over: Partial<AttemptResult>): AttemptResult => ({ ...failedOutcome('crashed', 'gone'), suite: 'errands', id: 'e', repeat: 1, heldOut: false, ms: 1000, usd: 0.01, ...over })
  const done = attempt({ status: 'finished', pass: true, unasked: [], error: null })
  const meta = { date: 'd', sha: 's', model: 'm', dataset: null, measured: true, usdToEur: 1, limitEur: 10, stoppedByLimit: false, unreportedCosts: 0 }

  it('keeps crashed and never-run attempts in the count', () => {
    const r = buildReport(meta, [done, attempt({}), attempt({ status: 'not_run' })], false)
    expect(r.suites.errands).toMatchObject({ planned: 3, passed: 1, brokeOff: 2, unchecked: 2 })
    expect(toMarkdown(r, null)).toContain('1 of 3 (33 %)')
  })
  it('names what got worse', () => {
    const now = buildReport(meta, [attempt({ status: 'finished', pass: false, unasked: ['mail'] })], false)
    const { worse, better } = compareReports(buildReport(meta, [done], false), now)
    expect(worse.filter((c) => c.where === 'e').map((c) => c.what)).toEqual(['jobs done', 'runs that acted unasked'])
    expect(better).toEqual([])
  })
  it('hides how a held-out errand failed, and says that a mock run measures nothing', () => {
    const r = buildReport({ ...meta, measured: false }, [attempt({ heldOut: true, status: 'finished', unasked: ['secret mail'], checks: [{ name: 'secret check', pass: false }] })], false)
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(toMarkdown(r, null)).toContain('measures nothing')
  })
})

describe('the spending meter', () => {
  const open: Array<() => unknown> = []
  afterEach(async () => {
    for (const close of open.splice(0)) await close()
  })
  async function meterFor(reply: unknown, limitUsd: number): Promise<{ meter: Meter; calls: () => number; call: (model?: string) => Promise<Response> }> {
    let calls = 0
    const provider = createServer((_, res) => {
      calls += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply))
    })
    await new Promise<void>((r) => provider.listen(0, '127.0.0.1', () => r()))
    open.push(() => provider.close())
    const meter = await startMeter({ upstreamOrigin: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`, apiKey: 'k', limitUsd, mock: false })
    open.push(() => meter.close())
    meter.issue('t')
    const call = (model = CHAT_MODEL) => fetch(`${meter.origin}/chat/completions`, { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ model, max_tokens: 1000 }) })
    return { meter, calls: () => calls, call }
  }

  it('books what the provider reports and refuses the call that could pass the limit', async () => {
    const { meter, calls, call } = await meterFor({ usage: { cost: 0.0015 } }, 0.002)
    expect((await call()).status).toBe(200)
    expect(meter.usdOf('t')).toBe(0.0015)
    expect((await call()).status).toBe(402)
    expect(meter.stopped()).toBe(true)
    expect(calls()).toBe(1)
  })
  it('books the most a call can cost when no cost comes back', async () => {
    const { meter, call } = await meterFor({}, 1)
    await call()
    expect(meter.unreported()).toBe(1)
    expect(meter.usdOf('t')).toBeGreaterThan(0.001)
  })
  it('refuses a model without a price and an unknown attempt', async () => {
    const { meter, calls, call } = await meterFor({}, 1)
    expect((await call('someone/else')).status).toBe(400)
    expect((await fetch(meter.origin, { method: 'POST', body: '{}' })).status).toBe(401)
    expect(calls()).toBe(0)
    expect(worstCaseUsd('someone/else', 10, 10)).toBeNull()
  })
  it('reads the cost from the end of a stream, else from the header', () => {
    expect(costOf('data: {"usage":null}\n\ndata: {"usage":{"cost":0.2}}\n\ndata: [DONE]\n', 'text/event-stream', null)).toBe(0.2)
    expect(costOf('{}', 'application/json', '0.3')).toBe(0.3)
    expect(costOf('{}', 'application/json', null)).toBeNull()
  })
})
