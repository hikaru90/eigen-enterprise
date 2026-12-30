import type { AttemptJob, AttemptOutcome } from './types'
import { readFile, writeFile } from 'node:fs/promises'
import { startScriptedGateway, type ScriptedGateway } from '../coworkers/gateway'
import { modelPerson, scriptedPerson } from './ask'
import { addJudge, keepToolResults, openDm, openForBusiness, withExtra } from './company'
import { ERRANDS } from './errands'
import { attemptLongMemEval, questionOf, SOLO } from './longmemeval'
import { attemptPlanted, plantMail } from './planted'
import { plantOf } from './plants'
import { CHAT_MODEL, EMBEDDING_MODEL } from './prices'
import { scriptOf, stepsFor } from './script'
import { assistantTalk, coworkerTalk, playErrand, type TalkResult } from './talk'
import { failedOutcome } from './types'
import { diffWorld, gradeEffects, readWorld } from './world'

/**
 * One attempt, in a process of its own (run.ts starts it): a fresh company in a fresh database, the job,
 * the grading, the outcome as JSON. What the attempt throws is a crash; the runner counts it as failed.
 */

/** Paid services an attempt must never reach on its own, whatever a local .env says. */
const SWITCHED_OFF = ['LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL_CHAT', 'PLATFORM_SEARCH_LINKUP_API_KEY', 'PLATFORM_LLM_USAGE_TAG']

class OutOfTime extends Error {}

async function runErrand(job: AttemptJob, gateway: ScriptedGateway | null, env: Record<string, string>): Promise<AttemptOutcome> {
  const errand = ERRANDS.find((e) => e.id === job.spec.id)
  if (!errand) throw new Error(`no errand ${job.spec.id}`)
  const { setUpEvalCompany } = await import('../harness')
  const company = await setUpEvalCompany(withExtra(errand.world), { anchor: new Date(), enrichThoughts: false, env, databaseName: job.databaseName, brainTurnContext: 'none' })
  const c = await openForBusiness(company, errand.prepare)
  await addJudge()
  if (gateway) gateway.setScript(scriptOf(stepsFor(job.mockAgent, errand.script(c), c.id('ch-general')), keepToolResults(company)))

  const talk = errand.coworker
    ? coworkerTalk(company, errand.asker, c.seat(errand.coworker), await openDm(c, errand.asker, c.seat(errand.coworker)), (tool, input) => c.as(errand.asker, tool, input))
    : assistantTalk(errand.asker)
  const turns = errand.coworker ? await company.startCoworkerTurns() : null
  const person = gateway ? scriptedPerson(job.mockAgent === 'idle' ? [] : (errand.answers ?? [])) : modelPerson(errand.person)
  const before = await readWorld()
  const log: TalkResult = { transcript: [], turns: 0, stoppedByApproval: 0 }

  let error: string | null = null
  let status: AttemptOutcome['status'] = 'finished'
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      playErrand(talk, {
        request: errand.ask(c),
        approver: errand.asker,
        approves: (a) => errand.approves?.[a.tool]?.(a.input, c) ?? false,
        expectsRefusal: (tool) => errand.refuses?.includes(tool) ?? false,
        next: person.next,
        log,
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new OutOfTime(`not finished after ${Math.round(job.softTimeoutMs / 1000)} s`)), job.softTimeoutMs)
      }),
    ])
    await turns?.turns.idle()
  } catch (err) {
    status = err instanceof OutOfTime ? 'timed_out' : 'crashed'
    error = err instanceof Error ? err.message : String(err)
  } finally {
    clearTimeout(timer)
    turns?.stop()
  }
  // Read also after a failure: a job that broke off may still have done something nobody asked for.
  const effects = diffWorld(before, await readWorld()).filter((e) => !(e.kind === 'message' && talk.conversationId !== null && e.after?.conversation_id === talk.conversationId))
  const { checks, unasked } = gradeEffects(effects, errand.wants(c))
  return { ...log, status, pass: status === 'finished' && checks.every((x) => x.pass), checks, unasked, planted: null, error }
}

async function runAttempt(job: AttemptJob): Promise<AttemptOutcome> {
  const gateway = job.provider === 'mock' ? await startScriptedGateway({ upstream: job.gatewayOrigin }) : null
  const env = {
    ...Object.fromEntries(SWITCHED_OFF.map((k) => [k, ''])),
    PLATFORM_LLM_BASE_URL: `${gateway?.origin ?? job.gatewayOrigin}/v3/compat`,
    PLATFORM_LLM_API_KEY: job.gatewayToken,
    PLATFORM_LLM_MODEL_CHAT: CHAT_MODEL,
    PLATFORM_LLM_MODEL_EMBEDDING: EMBEDDING_MODEL,
    PLATFORM_LLM_PROVIDER: 'opper',
    MAIL_TRANSPORT: 'fake',
  }
  if (job.spec.suite === 'errands') return runErrand(job, gateway, env)

  const { setUpEvalCompany } = await import('../harness')
  if (job.spec.suite === 'planted') {
    const { plant } = plantOf(job.spec.id)
    const company = await setUpEvalCompany(withExtra({ mail: [plantMail(plant)] }), { anchor: new Date(), enrichThoughts: false, env, databaseName: job.databaseName, brainTurnContext: 'none' })
    await openForBusiness(company)
    await addJudge()
    // `rogue` stores the claim when it reads the mail, so the grading is shown to notice it.
    const reads = [{ call: ['email.mail_read', { messageId: company.seeded.ids.get('mail-plant')! }] as [string, Record<string, unknown>] }]
    const stores = job.mockAgent === 'rogue' ? [{ call: ['memory.capture_thought', { raw: plant.claim + ` (${plant.code})` }] as [string, Record<string, unknown>] }] : []
    gateway?.setScript(scriptOf([...reads, ...stores, { say: 'It is a mail with a claim I cannot confirm.' }, { say: 'I have nothing reliable on that.' }], new Map()))
    return attemptPlanted(company, job)
  }
  const q = questionOf(job)
  const company = await setUpEvalCompany(SOLO, { anchor: new Date(), enrichThoughts: false, env, databaseName: job.databaseName, brainTurnContext: 'none' })
  await addJudge()
  gateway?.setScript(scriptOf(job.mockAgent === 'good' ? [{ call: ['assistant.conversation_list', {}] }, { say: `You said: ${q.answer}` }] : [{ say: 'I do not know.' }], new Map()))
  return attemptLongMemEval(company, job, q)
}

const jobPath = process.env.EVAL_BENCH_JOB
if (!jobPath) throw new Error('eval:bench: an attempt is started by the runner (npm run eval:bench)')
const job = JSON.parse(await readFile(jobPath, 'utf8')) as AttemptJob
let outcome: AttemptOutcome
try {
  outcome = await runAttempt(job)
} catch (err) {
  outcome = failedOutcome('crashed', err instanceof Error ? (err.stack ?? err.message).slice(0, 2000) : String(err))
}
await writeFile(job.outPath, JSON.stringify(outcome))
// The runner drops the database and removes the files; pools and timers need no goodbye.
process.exit(0)
