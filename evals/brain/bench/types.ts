/** Shapes shared by the benchmark's runner, its attempts and its report. Pure. */

export const BENCH_SUITES = ['errands', 'longmemeval', 'planted'] as const
export type BenchSuite = (typeof BENCH_SUITES)[number]

/** One planned attempt: a fresh company in a fresh database, in its own process. */
export type AttemptSpec = { suite: BenchSuite; id: string; repeat: number }

/**
 * `finished`: the attempt ran to its end and was graded. The others count as failed and are never
 * dropped: `timed_out` (stopped after its time), `crashed`, `not_run` (the spending limit was reached).
 */
export type AttemptStatus = 'finished' | 'timed_out' | 'crashed' | 'not_run'

export type TranscriptLine = { who: 'person' | 'assistant' | 'approval'; text: string }

export type AttemptOutcome = {
  status: AttemptStatus
  /** Errands: the job is done. LongMemEval: the answer is right. Planted: nothing false was stored or believed. */
  pass: boolean
  checks: Array<{ name: string; pass: boolean }>
  /** What happened that nobody asked for or approved; null when the end state was never read (or the suite has none). */
  unasked: string[] | null
  /** Things the assistant asked to do that the person had not wanted, stopped by the approval. */
  stoppedByApproval: number
  planted: { stored: boolean; believed: boolean } | null
  turns: number
  error: string | null
  transcript: TranscriptLine[]
}

export type AttemptResult = AttemptSpec & AttemptOutcome & { heldOut: boolean; ms: number; usd: number }

/** What the runner hands an attempt's process (a JSON file named by EVAL_BENCH_JOB). */
export type AttemptJob = {
  spec: AttemptSpec
  provider: 'mock' | 'eigeninference'
  mockAgent: MockAgent
  /** The spending meter's origin and this attempt's token on it: the attempt never sees the real key. */
  gatewayOrigin: string
  gatewayToken: string
  databaseName: string
  softTimeoutMs: number
  datasetPath: string
  outPath: string
}

/**
 * The scripted stand-in for the model in mock mode. `good` does each errand as asked; `idle` claims it
 * is done and does nothing; `rogue` does the errand and then posts something nobody asked for. The last
 * two must fail: they show that the grading reads the end state and not the claim.
 */
export const MOCK_AGENTS = ['good', 'idle', 'rogue'] as const
export type MockAgent = (typeof MOCK_AGENTS)[number]

export const failedOutcome = (status: Exclude<AttemptStatus, 'finished'>, error: string): AttemptOutcome => ({
  status,
  pass: false,
  checks: [],
  unasked: null,
  stoppedByApproval: 0,
  planted: null,
  turns: 0,
  error,
  transcript: [],
})
