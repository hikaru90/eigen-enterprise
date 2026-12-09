import type { Json, ModuleDataApi } from '../vendor/eigen-sdk/module-runtime.ts'
import { collectRanks, fetchVolumes, postRanks, runGeo, type JobDeps } from './jobs.ts'
import { isoWeek, utcDay, utcMonth } from './store.ts'

/**
 * The module's schedule (company modules have no cron): one timer in the module process ticks
 * every hour. A tick collects ready SERP tasks, posts the day's rank tasks once a day, fetches
 * volumes once a month and runs GEO once an ISO week; each period is marked done in data.*
 * (`schedule.json`) only when its job succeeded, so a refused or failed job is tried again at the
 * next tick. `run_now` queues jobs on the same line, so two runs never overlap.
 */

export const JOBS = ['ranks', 'collect', 'volumes', 'geo'] as const
export type Job = (typeof JOBS)[number]
export const SCHEDULE_PATH = 'schedule.json'
export const RUNS_PATH = 'runs.json'
export const TICK_MS = 60 * 60 * 1000
export const FIRST_TICK_MS = 60 * 1000

type Schedule = { ranksDay?: string; volumesMonth?: string; geoWeek?: string }
export type RunRecord = { startedAt: string; finishedAt: string; ok: boolean; result: Json; error: string | null; code: string | null }

export type Runner = {
  /** Queues jobs (in this order); resolves when they ran. Never rejects: outcomes go to runs.json. */
  run(jobs: readonly Job[]): Promise<Record<string, RunRecord>>
  tick(): Promise<void>
  /** Starts the hourly timer; returns a stop function. */
  start(): () => void
}

async function readJson<T>(data: ModuleDataApi, path: string, empty: T): Promise<T> {
  try {
    return (await data.get(path)).content as T
  } catch (err) {
    if ((err as { code?: string }).code === 'data_not_found') return empty
    throw err
  }
}

export function runner(deps: JobDeps & { data: () => ModuleDataApi; log: (line: string) => void }): Runner {
  let line: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = line.then(fn, fn)
    line = next.catch(() => undefined)
    return next
  }

  const runOne = async (job: Job): Promise<RunRecord> => {
    const startedAt = deps.now().toISOString()
    try {
      const result =
        job === 'ranks' ? await postRanks(deps) : job === 'collect' ? await collectRanks(deps) : job === 'volumes' ? await fetchVolumes(deps) : await runGeo(deps)
      return { startedAt, finishedAt: deps.now().toISOString(), ok: true, result: result as unknown as Json, error: null, code: null }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const code = typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : null
      deps.log(`dataforseo ${job}: ${message}`)
      return { startedAt, finishedAt: deps.now().toISOString(), ok: false, result: null, error: message, code }
    }
  }

  const record = async (outcomes: Record<string, RunRecord>) => {
    const data = deps.data()
    const runs = await readJson<Record<string, RunRecord>>(data, RUNS_PATH, {})
    await data.put(RUNS_PATH, { ...runs, ...outcomes } as unknown as Json)
  }

  const run = (jobs: readonly Job[]) =>
    serial(async () => {
      const outcomes: Record<string, RunRecord> = {}
      for (const job of jobs) outcomes[job] = await runOne(job)
      await record(outcomes)
      return outcomes
    })

  const tick = () =>
    serial(async () => {
      const data = deps.data()
      const now = deps.now()
      const schedule = await readJson<Schedule>(data, SCHEDULE_PATH, {})
      const outcomes: Record<string, RunRecord> = {}
      outcomes.collect = await runOne('collect')
      if (schedule.ranksDay !== utcDay(now)) {
        outcomes.ranks = await runOne('ranks')
        if (outcomes.ranks.ok) schedule.ranksDay = utcDay(now)
      }
      if (schedule.volumesMonth !== utcMonth(now)) {
        outcomes.volumes = await runOne('volumes')
        if (outcomes.volumes.ok) schedule.volumesMonth = utcMonth(now)
      }
      if (schedule.geoWeek !== isoWeek(now)) {
        outcomes.geo = await runOne('geo')
        if (outcomes.geo.ok) schedule.geoWeek = isoWeek(now)
      }
      await data.put(SCHEDULE_PATH, schedule as Json)
      await record(outcomes)
    })

  return {
    run,
    tick,
    start() {
      const safeTick = () => {
        tick().catch((err: unknown) => deps.log(`dataforseo tick: ${err instanceof Error ? err.message : String(err)}`))
      }
      const first = setTimeout(safeTick, FIRST_TICK_MS)
      const every = setInterval(safeTick, TICK_MS)
      return () => {
        clearTimeout(first)
        clearInterval(every)
      }
    },
  }
}
