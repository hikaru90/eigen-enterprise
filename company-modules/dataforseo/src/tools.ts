import { moduleError, type Json, type ModuleDataApi, type ToolHandler } from '../vendor/eigen-sdk/module-runtime.ts'
import { JOBS, RUNS_PATH, type Job, type Runner } from './runner.ts'
import { readSettings, writeSettings, type SettingsPatch } from './settings.ts'
import { monthStart, type Store } from './store.ts'

/** The tools of module.yaml `provides.tools`, over one store and one runner. */

export const MAX_KEYWORDS = 1000
export const MAX_QUESTIONS = 100
export const KEYWORD_MAX_CHARS = 80
export const KEYWORD_MAX_WORDS = 10
export const QUESTION_MAX_CHARS = 250
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const WEEK = /^\d{4}-W\d{2}$/
const MONTH = /^\d{4}-\d{2}$/

type In = Record<string, unknown>
const asJson = (v: unknown): Json => v as Json

function place(item: In, where: string): { locationCode: number; languageCode: string } {
  const locationCode = item.locationCode
  const languageCode = item.languageCode
  if (typeof locationCode !== 'number' || !Number.isInteger(locationCode) || locationCode < 1) {
    throw moduleError('invalid_input', `${where}: locationCode must be a DataForSEO location code (2840 = United States, 2276 = Germany)`)
  }
  if (typeof languageCode !== 'string' || !LANGUAGE.test(languageCode)) {
    throw moduleError('invalid_input', `${where}: languageCode must be a DataForSEO language code like en or de`)
  }
  return { locationCode, languageCode }
}

/** Keywords as DataForSEO keeps them: trimmed, single spaces, lower case. */
export function normalizeKeyword(raw: unknown, where: string): string {
  if (typeof raw !== 'string') throw moduleError('invalid_input', `${where}: keyword must be text`)
  const k = raw.trim().replace(/\s+/g, ' ').toLowerCase()
  if (k.length === 0 || k.length > KEYWORD_MAX_CHARS) throw moduleError('invalid_input', `${where}: a keyword has 1–${KEYWORD_MAX_CHARS} characters`)
  if (k.split(' ').length > KEYWORD_MAX_WORDS) throw moduleError('invalid_input', `${where}: a keyword has at most ${KEYWORD_MAX_WORDS} words`)
  return k
}

export function moduleTools(deps: { store: Store; runner: Runner; now: () => Date }): Record<string, ToolHandler> {
  const { store, runner } = deps
  const spentThisMonth = () => store.spendSince(monthStart(deps.now()))
  const readRuns = async (data: ModuleDataApi) => {
    try {
      return (await data.get(RUNS_PATH)).content
    } catch (err) {
      if ((err as { code?: string }).code === 'data_not_found') return {}
      throw err
    }
  }

  return {
    async settings_get(_input, ctx) {
      return asJson({ settings: await readSettings(ctx.data), monthToDateUsd: round6(await spentThisMonth()), lastRuns: await readRuns(ctx.data) })
    },

    async settings_set(input, ctx) {
      const settings = await writeSettings(ctx.data, input as SettingsPatch)
      return asJson({ settings })
    },

    async keywords(input) {
      const all = (input as In).includeUntracked === true
      return asJson({ keywords: await store.keywords(!all) })
    },

    async track_keywords(input) {
      const list = (input as In).keywords
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_KEYWORDS) {
        throw moduleError('invalid_input', `keywords must list 1–${MAX_KEYWORDS} keywords`)
      }
      const rows = list.map((item: In, i) => ({ keyword: normalizeKeyword(item.keyword, `keywords[${i}]`), ...place(item, `keywords[${i}]`) }))
      return asJson({ keywords: await store.addKeywords(rows) })
    },

    async untrack_keyword(input) {
      const id = (input as In).id
      if (typeof id !== 'number' || !Number.isInteger(id)) throw moduleError('invalid_input', 'id must be a keyword id')
      if (!(await store.deactivateKeyword(id))) throw moduleError('not_found', `no keyword ${id}`)
      return { untracked: id }
    },

    async rankings(input) {
      const f = input as In
      for (const k of ['from', 'to'] as const) {
        if (f[k] !== undefined && (typeof f[k] !== 'string' || !DAY.test(f[k] as string))) throw moduleError('invalid_input', `${k} must be YYYY-MM-DD`)
      }
      return asJson({
        rankings: await store.rankings({
          ...(typeof f.keywordId === 'number' ? { keywordId: f.keywordId } : {}),
          ...(typeof f.from === 'string' ? { from: f.from } : {}),
          ...(typeof f.to === 'string' ? { to: f.to } : {}),
        }),
      })
    },

    async volumes(input) {
      const f = input as In
      return asJson({ volumes: await store.volumes(typeof f.keywordId === 'number' ? { keywordId: f.keywordId } : {}) })
    },

    async geo_questions(input) {
      const all = (input as In).includeInactive === true
      return asJson({ questions: await store.geoQuestions(!all) })
    },

    async geo_questions_set(input) {
      const list = (input as In).questions
      if (!Array.isArray(list) || list.length > MAX_QUESTIONS) throw moduleError('invalid_input', `questions must list 0–${MAX_QUESTIONS} questions`)
      const rows = list.map((item: In, i) => {
        const q = typeof item.question === 'string' ? item.question.trim().replace(/\s+/g, ' ') : ''
        if (q.length === 0 || q.length > QUESTION_MAX_CHARS) throw moduleError('invalid_input', `questions[${i}]: a question has 1–${QUESTION_MAX_CHARS} characters`)
        return { question: q, ...place(item, `questions[${i}]`) }
      })
      return asJson({ questions: await store.setGeoQuestions(rows) })
    },

    async geo_results(input) {
      const f = input as In
      if (f.week !== undefined && (typeof f.week !== 'string' || !WEEK.test(f.week))) throw moduleError('invalid_input', 'week must be YYYY-Www (ISO week)')
      return asJson({
        results: await store.geoResults({
          ...(typeof f.week === 'string' ? { week: f.week } : {}),
          ...(typeof f.questionId === 'number' ? { questionId: f.questionId } : {}),
        }),
      })
    },

    async spend(input, ctx) {
      const f = input as In
      const now = deps.now()
      let since = monthStart(now)
      let until: Date | null = null
      if (f.month !== undefined) {
        if (typeof f.month !== 'string' || !MONTH.test(f.month)) throw moduleError('invalid_input', 'month must be YYYY-MM')
        const [y, m] = f.month.split('-').map(Number) as [number, number]
        since = new Date(Date.UTC(y, m - 1, 1))
        until = new Date(Date.UTC(y, m, 1))
      }
      const lines = await store.spendByEndpoint(since, until)
      const settings = await readSettings(ctx.data)
      return asJson({
        month: since.toISOString().slice(0, 7),
        totalUsd: round6(lines.reduce((sum, l) => sum + l.costUsd, 0)),
        limitUsd: settings.monthlyLimitUsd,
        byEndpoint: lines.map((l) => ({ ...l, costUsd: round6(l.costUsd) })),
      })
    },

    async run_now(input) {
      const jobs = (input as In).jobs
      if (!Array.isArray(jobs) || jobs.length === 0 || jobs.some((j) => !(JOBS as readonly string[]).includes(j as string))) {
        throw moduleError('invalid_input', `jobs must list some of ${JOBS.join(', ')}`)
      }
      const queued = [...new Set(jobs as Job[])]
      void runner.run(queued)
      return { queued }
    },
  }
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6
