import 'dotenv/config'
import type { AttemptJob, AttemptOutcome, AttemptResult, AttemptSpec, BenchSuite } from './types'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadLongMemEvalDataset } from '../../longmemeval/load-dataset'
import { API_KEY_ENV, BENCH_USAGE, parseBenchArgs, requireBudget, type BenchArgs } from './args'
import { requireDataset } from './dataset'
import { ERRANDS } from './errands'
import { sampleQuestions } from './longmemeval'
import { startMeter } from './meter'
import { plantAttemptIds } from './plants'
import { removeOwnPostgres, startOwnPostgres } from './postgres'
import { CHAT_MODEL, estimateUsd, JUDGE_MODEL, OPPER_BASE_URL, PRICES_READ_ON } from './prices'
import { buildReport, compareReports, toMarkdown, type BenchReport } from './report'
import { BENCH_SUITES, failedOutcome } from './types'

/**
 * The benchmark runner: plans the attempts, checks key, limit and estimate, and runs every attempt in a
 * process and a database of its own (see evals/README.md). Whatever happens to an attempt, it stays in
 * the count. The database servers and working files are removed at the end, also after Ctrl-C.
 */

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')
/** After this the attempt is stopped and graded as failed; a process that does not answer is ended later. */
const SOFT_TIMEOUT_MS: Record<BenchSuite, number> = { errands: 6 * 60_000, longmemeval: 20 * 60_000, planted: 8 * 60_000 }
const SETUP_AND_GRACE_MS = 3 * 60_000

function plan(args: BenchArgs, questionIds: string[]): AttemptSpec[] {
  const ids: Record<BenchSuite, string[]> = { errands: ERRANDS.map((e) => e.id), longmemeval: questionIds, planted: plantAttemptIds() }
  const suites = BENCH_SUITES.filter((s) => args.suite === 'all' || args.suite === s)
  const known = suites.flatMap((s) => ids[s])
  for (const id of args.only ?? []) if (!known.includes(id)) throw new Error(`unknown job ${id}. There are: ${known.join(', ')}`)
  // Repeat by repeat: a run that has to stop has seen every job as often as any other.
  return Array.from({ length: args.repeats }, (_, r) => r + 1).flatMap((repeat) =>
    suites.flatMap((suite) => ids[suite].filter((id) => !args.only || args.only.includes(id)).map((id) => ({ suite, id, repeat }))),
  )
}

async function startMockGateway(): Promise<{ origin: string; child: ChildProcess }> {
  const port = await new Promise<number>((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number }
      srv.close(() => resolve(port))
    })
  })
  const child = spawn(process.execPath, [join(root, 'scripts/mock-gateway.mjs')], { env: { ...process.env, MOCK_GATEWAY_PORT: String(port) }, stdio: 'ignore' })
  const origin = `http://127.0.0.1:${port}`
  for (let i = 0; i < 50; i += 1) {
    if (await fetch(`${origin}/v1/models`).then(() => true, () => false)) return { origin, child }
    await new Promise((r) => setTimeout(r, 100))
  }
  child.kill()
  throw new Error('the mock gateway did not start within 5 s')
}

const children = new Set<ChildProcess>()

/** Runs one attempt's process to its end and reads its outcome; never throws. */
async function runProcess(job: AttemptJob, databaseUrl: string, jobPath: string, workDir: string): Promise<AttemptOutcome> {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: databaseUrl, EVAL_BENCH_JOB: jobPath, TMPDIR: workDir }
  delete env[API_KEY_ENV]
  const child = spawn(join(root, 'node_modules/.bin/vite-node'), ['--config', 'vitest.config.ts', "--options.transformMode.ssr=.*", 'evals/brain/bench/attempt.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  children.add(child)
  let tail = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d: Buffer) => (tail = `${tail}${d.toString()}`.slice(-4000)))
  let killed = false
  const timer = setTimeout(() => {
    killed = true
    child.kill('SIGKILL')
  }, job.softTimeoutMs + SETUP_AND_GRACE_MS)
  const code = await new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null))
    child.once('close', resolve)
  })
  clearTimeout(timer)
  children.delete(child)
  await writeFile(`${job.outPath}.log`, tail)
  if (existsSync(job.outPath)) return JSON.parse(await readFile(job.outPath, 'utf8')) as AttemptOutcome
  return killed ? failedOutcome('timed_out', 'the attempt did not answer any more and was ended') : failedOutcome('crashed', `the attempt’s process ended (${code}) without a result: ${tail.trim().split('\n').slice(-5).join(' / ')}`)
}

async function main(): Promise<void> {
  const args = parseBenchArgs(process.argv.slice(2))
  const earlier = args.compare ? (JSON.parse(await readFile(args.compare, 'utf8')) as BenchReport) : null

  const recalls = args.suite === 'all' || args.suite === 'longmemeval'
  const datasetPath = recalls ? await requireDataset(args.dataset) : ''
  const specs = plan(args, recalls ? sampleQuestions(loadLongMemEvalDataset(datasetPath), args.questions).map((q) => q.question_id) : [])

  const real = args.provider === 'eigeninference'
  let budget: ReturnType<typeof requireBudget> | null = null
  if (real) {
    budget = requireBudget(args, process.env[API_KEY_ENV], estimateUsd(specs))
    console.log(`[eval:bench] ${specs.length} attempts, estimated ${budget.estimateEur.toFixed(2)} € (assumed tokens, list prices of ${PRICES_READ_ON}); hard limit ${budget.limitEur.toFixed(2)} €`)
    if (!args.confirm) {
      console.log('[eval:bench] nothing was started: add --confirm to spend this')
      return
    }
  }

  const runId = randomUUID().slice(0, 8)
  const workDir = await mkdtemp(join(tmpdir(), `ee-eval-bench-${runId}-`))
  const servers: string[] = []
  const mock = real ? null : await startMockGateway()
  const meter = await startMeter({ upstreamOrigin: mock?.origin ?? new URL(OPPER_BASE_URL).origin, apiKey: budget?.apiKey ?? 'mock', limitUsd: budget?.limitUsd ?? null, mock: !real })
  let interrupted = false
  const interrupt = () => {
    interrupted = true
    for (const c of children) c.kill('SIGKILL')
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)

  const results: AttemptResult[] = []
  try {
    const queue = specs.map((spec, n) => ({ spec, n }))
    const work = async (_: unknown, lane: number) => {
      const server = `ee-eval-bench-${runId}-${lane}`
      servers.push(server)
      const databaseUrl = await startOwnPostgres(server)
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { spec, n } = next
        const heldOut = spec.suite === 'errands' && ERRANDS.find((e) => e.id === spec.id)!.heldOut === true
        const started = Date.now()
        const token = `bench-${runId}-${n}`
        meter.issue(token)
        let outcome: AttemptOutcome
        if (interrupted) outcome = failedOutcome('not_run', 'the run was interrupted')
        else if (meter.stopped()) outcome = failedOutcome('not_run', 'the spending limit was reached before this attempt')
        else {
          const job: AttemptJob = { spec, provider: args.provider, mockAgent: args.mockAgent, gatewayOrigin: meter.origin, gatewayToken: token, databaseName: 'ee_eval_bench', softTimeoutMs: SOFT_TIMEOUT_MS[spec.suite], datasetPath, outPath: join(workDir, `${n}.out.json`) }
          const jobPath = join(workDir, `${n}.job.json`)
          await writeFile(jobPath, JSON.stringify(job))
          outcome = await runProcess(job, databaseUrl, jobPath, workDir)
        }
        const result: AttemptResult = { ...spec, ...outcome, heldOut, ms: Date.now() - started, usd: meter.usdOf(token) }
        results.push(result)
        console.log(`[eval:bench] ${results.length}/${specs.length} ${spec.suite} ${spec.id} #${spec.repeat}: ${result.status === 'finished' ? (result.pass ? 'pass' : 'fail') : result.status}${(result.unasked?.length ?? 0) > 0 ? ', acted unasked' : ''} (${Math.round(result.ms / 1000)} s)`)
      }
    }
    await Promise.all(Array.from({ length: Math.min(args.parallel, specs.length) }).map(work))

    results.sort((a, b) => specs.findIndex((s) => s.suite === a.suite && s.id === a.id && s.repeat === a.repeat) - specs.findIndex((s) => s.suite === b.suite && s.id === b.id && s.repeat === b.repeat))
    const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim()
    const report = buildReport(
      {
        date: new Date().toISOString().slice(0, 16).replace('T', ' '),
        sha: `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain', '--untracked-files=no') ? '+changes' : ''}`,
        model: real ? `${CHAT_MODEL} on eigenInference${recalls ? `, judged by ${JUDGE_MODEL}` : ''}` : `mock script (${args.mockAgent})`,
        dataset: recalls ? args.dataset : null,
        measured: real,
        usdToEur: args.usdToEur,
        limitEur: args.limitEur,
        stoppedByLimit: meter.stopped(),
        unreportedCosts: meter.unreported(),
      },
      results,
      args.showHeldOut,
    )
    const markdown = toMarkdown(report, earlier ? compareReports(earlier, report) : null)
    const dir = join(root, 'evals/reports/bench')
    await mkdir(dir, { recursive: true })
    const stem = join(dir, `${report.date.replace(/[ :]/g, '-')}-${args.suite}-${args.provider}-${runId}`)
    await writeFile(`${stem}.json`, `${JSON.stringify(report, null, 2)}\n`)
    await writeFile(`${stem}.md`, markdown)
    console.log(`\n${markdown.split('\n## By job')[0]}\n[eval:bench] wrote ${stem}.md and .json`)
  } finally {
    for (const c of children) c.kill('SIGKILL')
    await Promise.allSettled(servers.map(removeOwnPostgres))
    await meter.close()
    mock?.child.kill()
    await rm(workDir, { recursive: true, force: true })
  }
}

try {
  await main()
  process.exit(0)
} catch (err) {
  console.error(`[eval:bench] ${err instanceof Error ? err.message : String(err)}${process.argv.length > 2 ? '' : `\n${BENCH_USAGE}`}`)
  process.exit(1)
}
