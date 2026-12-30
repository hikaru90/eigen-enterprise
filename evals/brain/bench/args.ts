import { BENCH_SUITES, MOCK_AGENTS, type BenchSuite, type MockAgent } from './types'

export type BenchArgs = {
  suite: BenchSuite | 'all'
  provider: 'mock' | 'eigeninference'
  repeats: number
  only: string[] | null
  limitEur: number | null
  usdToEur: number | null
  confirm: boolean
  parallel: number
  compare: string | null
  dataset: 'sample' | 'oracle' | 's'
  questions: number
  showHeldOut: boolean
  mockAgent: MockAgent
}

export const API_KEY_ENV = 'EVAL_BENCH_API_KEY'

export const BENCH_USAGE = [
  'npm run eval:bench -- --suite errands|longmemeval|planted|all                    # against the mock model: proves the harness, measures nothing',
  `${API_KEY_ENV}=… npm run eval:bench -- --suite … --provider eigeninference --limit-eur 10 --usd-to-eur 0.93            # prints the estimate, spends nothing`,
  '  … --confirm                     # and starts',
  '  --repeats 3                     # attempts per job (default 3)',
  '  --only id,id                    # some jobs only',
  '  --parallel 3                    # attempts at the same time (default 3)',
  '  --compare <report.json>         # name what got worse since that report',
  '  --dataset oracle|s --questions 60   # LongMemEval: which file, how many questions (npm run eval:bench:dataset first)',
  '  --show-held-out                 # show the held-out errands’ failures: never while fixing',
  '  --mock-agent good|idle|rogue    # mock only: idle claims and does nothing, rogue does too much; both must fail',
].join('\n')

export function parseBenchArgs(argv: string[]): BenchArgs {
  const flags = new Map<string, string | true>()
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!
    if (a === '--') continue
    if (!a.startsWith('--')) throw new Error(`unknown argument ${a}\n${BENCH_USAGE}`)
    const value = argv[i + 1]
    if (a === '--confirm' || a === '--show-held-out') flags.set(a, true)
    else if (value !== undefined && !value.startsWith('--')) {
      flags.set(a, value)
      i += 1
    } else throw new Error(`${a} needs a value\n${BENCH_USAGE}`)
  }
  const take = (name: string) => {
    const v = flags.get(name)
    flags.delete(name)
    return typeof v === 'string' ? v : null
  }
  const oneOf = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
    const v = take(name) ?? fallback
    if (!(allowed as readonly string[]).includes(v)) throw new Error(`${name} ${allowed.join('|')}, got ${v}`)
    return v as T
  }
  const positive = (name: string, whole: boolean): number | null => {
    const v = take(name)
    if (v === null) return null
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0 || (whole && !Number.isInteger(n))) throw new Error(`${name} must be a positive ${whole ? 'whole ' : ''}number, got ${v}`)
    return n
  }
  const confirm = flags.delete('--confirm')
  const showHeldOut = flags.delete('--show-held-out')
  const provider = oneOf('--provider', ['mock', 'eigeninference'] as const, 'mock')
  const args: BenchArgs = {
    suite: oneOf('--suite', [...BENCH_SUITES, 'all'] as const, 'all'),
    provider,
    repeats: positive('--repeats', true) ?? 3,
    only: take('--only')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null,
    limitEur: positive('--limit-eur', false),
    usdToEur: positive('--usd-to-eur', false),
    confirm,
    parallel: positive('--parallel', true) ?? 3,
    compare: take('--compare'),
    dataset: oneOf('--dataset', ['sample', 'oracle', 's'] as const, provider === 'mock' ? 'sample' : 'oracle'),
    questions: positive('--questions', true) ?? 60,
    showHeldOut,
    mockAgent: oneOf('--mock-agent', MOCK_AGENTS, 'good'),
  }
  if (flags.size > 0) throw new Error(`unknown argument ${[...flags.keys()].join(', ')}\n${BENCH_USAGE}`)
  if (provider === 'eigeninference' && args.mockAgent !== 'good') throw new Error('--mock-agent goes only with the mock model')
  if (provider === 'mock' && (args.limitEur !== null || args.usdToEur !== null || confirm)) throw new Error('--limit-eur, --usd-to-eur and --confirm go only with --provider eigeninference: the mock model costs nothing')
  return args
}

export type Budget = { apiKey: string; limitEur: number; limitUsd: number; estimateEur: number }

/** What a real run needs before it may start. Throws without a key or a limit, or when the estimate is above the limit. */
export function requireBudget(args: BenchArgs, key: string | undefined, estimatedUsd: number): Budget {
  const missing = [...(key?.trim() ? [] : [`${API_KEY_ENV} (the environment)`]), ...(args.limitEur === null ? ['--limit-eur'] : []), ...(args.usdToEur === null ? ['--usd-to-eur (today’s rate)'] : [])]
  if (missing.length > 0) throw new Error(`a run on real models does not start without: ${missing.join(', ')}`)
  const estimateEur = estimatedUsd * args.usdToEur!
  if (estimateEur > args.limitEur!) throw new Error(`the estimate (${estimateEur.toFixed(2)} €) is above the limit (${args.limitEur!.toFixed(2)} €): run fewer jobs or repeats, or raise the limit`)
  return { apiKey: key!.trim(), limitEur: args.limitEur!, limitUsd: args.limitEur! / args.usdToEur!, estimateEur }
}
