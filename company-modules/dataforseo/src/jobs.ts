import type { Gateway } from './gateway.ts'
import { moduleError } from '../vendor/eigen-sdk/module-runtime.ts'
import { TASK_CREATED } from './api.ts'
import { hostOf, onDomain, type GeoEngine, type Settings } from './settings.ts'
import { isoWeek, monthStart, utcDay, utcMonth, type GeoCheckInput, type GeoQuestionRow, type KeywordRow, type Store } from './store.ts'

/**
 * The four jobs. Each is safe to run again in the same period: ranks post only keywords without a
 * task for today, volumes fetch only keywords without volumes fetched this month, GEO asks only
 * question × engine pairs without a check this week; and the gateway's cache answers a repeated
 * request of the same period from `raw`.
 *
 * Structure only: a rank is the first organic result whose `domain` (as DataForSEO reports it)
 * is the target domain or one of its subdomains; a GEO check's `cited` is the same rule over the
 * sources DataForSEO lists, `mentioned` over the URLs of the brand entities DataForSEO lists. No
 * answer text is searched.
 */

export const RANK_ENGINE = 'google_organic_desktop'
export const SERP_BATCH = 100
export const VOLUME_BATCH = 1000
export const EXCERPT_CHARS = 500
const TASK_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export type JobDeps = { store: Store; gateway: Gateway; settings: () => Promise<Settings>; now: () => Date }

function target(s: Settings): string {
  if (s.targetDomain === null) {
    throw moduleError('target_domain_unset', 'Set the domain to track first (dataforseo.settings_set targetDomain).')
  }
  return s.targetDomain
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

const resultOf = (env: { tasks: { result: unknown[] | null }[] }): Record<string, unknown> | null =>
  (env.tasks[0]?.result?.[0] as Record<string, unknown> | undefined) ?? null

// ─── Ranks ──────────────────────────────────────────────────────────────────

/** Posts today's SERP tasks (standard queue) for every tracked keyword without one. */
export async function postRanks(d: JobDeps): Promise<{ posted: number }> {
  const s = await d.settings()
  target(s)
  const today = utcDay(d.now())
  const done = await d.store.postedKeywordIds(today, RANK_ENGINE)
  const todo = (await d.store.keywords(true)).filter((k) => !done.has(k.id))
  let posted = 0
  for (const batch of chunks(todo, SERP_BATCH)) {
    const body = batch.map((k) => ({
      keyword: k.keyword,
      location_code: k.locationCode,
      language_code: k.languageCode,
      depth: s.rankDepth,
      device: 'desktop',
      tag: String(k.id),
    }))
    const env = await d.gateway.call({
      endpoint: 'serp.google.organic.task_post',
      request: { method: 'POST', path: '/v3/serp/google/organic/task_post', body },
      paid: true,
      period: today,
      okTaskCodes: [TASK_CREATED],
    })
    const rows = env.tasks.map((t) => {
      const k = batch.find((x) => String(x.id) === t.data?.tag)
      if (!k) throw new Error(`DataForSEO task_post answered task ${t.id} with tag ${JSON.stringify(t.data?.tag)}, which names no keyword of this request`)
      return { id: t.id, keywordId: k.id, day: today, engine: RANK_ENGINE, depth: s.rankDepth }
    })
    await d.store.addSerpTasks(rows)
    posted += rows.length
  }
  return { posted }
}

type SerpItem = { type?: string; rank_group?: number; domain?: string | null; url?: string | null }

/** Collects the module's SERP tasks that DataForSEO lists as ready, and saves their ranks. */
export async function collectRanks(d: JobDeps): Promise<{ collected: number; waiting: number }> {
  const pending = await d.store.pendingSerpTasks()
  if (pending.length === 0) return { collected: 0, waiting: 0 }
  const domain = target(await d.settings())
  const ready = await d.gateway.call({
    endpoint: 'serp.google.organic.tasks_ready',
    request: { method: 'GET', path: '/v3/serp/google/organic/tasks_ready' },
    paid: false,
  })
  const readyIds = new Set(ready.tasks.flatMap((t) => (t.result ?? []) as { id?: string }[]).map((r) => r.id))
  let collected = 0
  for (const task of pending) {
    if (!readyIds.has(task.id)) continue
    if (!TASK_ID.test(task.id)) throw new Error(`serp_task ${task.id} is not a DataForSEO task id`)
    const env = await d.gateway.call({
      endpoint: 'serp.google.organic.task_get',
      request: { method: 'GET', path: `/v3/serp/google/organic/task_get/regular/${task.id}` },
      paid: false,
      period: task.id,
    })
    const items = ((resultOf(env)?.items as SerpItem[] | null) ?? []).filter((i) => i.type === 'organic')
    const hit = items.find((i) => onDomain(i.domain, domain))
    await d.store.saveRank(task, { position: hit?.rank_group ?? null, url: hit?.url ?? null })
    collected += 1
  }
  return { collected, waiting: pending.length - collected }
}

// ─── Volumes ────────────────────────────────────────────────────────────────

type VolumeResult = { keyword?: string; monthly_searches?: { year: number; month: number; search_volume: number | null }[] | null }

/** Fetches Google Ads monthly search volume for every tracked keyword not fetched this month. */
export async function fetchVolumes(d: JobDeps): Promise<{ keywords: number; months: number; unmatched: string[] }> {
  const now = d.now()
  const month = utcMonth(now)
  const done = await d.store.volumeFetchedIds(monthStart(now))
  const todo = (await d.store.keywords(true)).filter((k) => !done.has(k.id))
  const groups = new Map<string, KeywordRow[]>()
  for (const k of todo) {
    const key = `${k.locationCode}|${k.languageCode}`
    groups.set(key, [...(groups.get(key) ?? []), k])
  }
  let months = 0
  let keywords = 0
  const unmatched: string[] = []
  for (const group of groups.values()) {
    for (const batch of chunks(group, VOLUME_BATCH)) {
      const env = await d.gateway.call({
        endpoint: 'keywords_data.google_ads.search_volume.live',
        request: {
          method: 'POST',
          path: '/v3/keywords_data/google_ads/search_volume/live',
          body: [{ keywords: batch.map((k) => k.keyword), location_code: batch[0]!.locationCode, language_code: batch[0]!.languageCode }],
        },
        paid: true,
        period: month,
      })
      // DataForSEO answers each keyword in lower case; ours are stored lower-cased (tools.ts).
      const byText = new Map(batch.map((k) => [k.keyword, k]))
      const rows: { keywordId: number; year: number; month: number; searchVolume: number | null }[] = []
      for (const r of (env.tasks[0]?.result ?? []) as VolumeResult[]) {
        const k = r.keyword === undefined ? undefined : byText.get(r.keyword)
        if (!k) {
          unmatched.push(String(r.keyword))
          continue
        }
        keywords += 1
        for (const m of r.monthly_searches ?? []) rows.push({ keywordId: k.id, year: m.year, month: m.month, searchVolume: m.search_volume })
      }
      await d.store.saveVolumes(rows)
      months += rows.length
    }
  }
  return { keywords, months, unmatched }
}

// ─── GEO ────────────────────────────────────────────────────────────────────

type Source = { url?: string | null; domain?: string | null }
type Brand = { urls?: { url?: string | null; domain?: string | null }[] | null }

const excerpt = (text: unknown): string | null => (typeof text === 'string' && text.length > 0 ? text.slice(0, EXCERPT_CHARS) : null)
const uniqueUrls = (urls: (string | null | undefined)[]): string[] => [...new Set(urls.filter((u): u is string => typeof u === 'string' && u.length > 0))]
/** Whether a brand entity DataForSEO lists carries a URL on the target; null when none carries a URL. */
function mentionedBy(brands: Brand[] | null | undefined, domain: string): boolean | null {
  const urls = (brands ?? []).flatMap((b) => b.urls ?? [])
  if (urls.length === 0) return null
  return urls.some((u) => onDomain(u.domain ?? hostOf(u.url ?? ''), domain))
}
/** Questions compared as DataForSEO stores them: trimmed, lower case, single spaces. */
const sameQuestion = (a: string, b: string): boolean => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

const noData = (q: GeoQuestionRow, engine: GeoEngine, week: string): GeoCheckInput => ({
  questionId: q.id, engine, week, status: 'no_data', model: null, mentioned: null, cited: null, citedUrls: [], answerExcerpt: null,
})

async function ask(d: JobDeps, s: Settings, domain: string, engine: GeoEngine, q: GeoQuestionRow, week: string): Promise<GeoCheckInput> {
  if (engine === 'chat_gpt_scraper') {
    const env = await d.gateway.call({
      endpoint: 'ai_optimization.chat_gpt.llm_scraper.live',
      request: {
        method: 'POST',
        path: '/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced',
        body: [{ keyword: q.question, location_code: q.locationCode, language_code: q.languageCode }],
      },
      paid: true,
      period: week,
    })
    const r = resultOf(env)
    if (!r) return noData(q, engine, week)
    const sources = (r.sources as Source[] | null) ?? []
    return {
      questionId: q.id, engine, week, status: 'answered',
      model: typeof r.model === 'string' ? r.model : null,
      mentioned: mentionedBy(r.brand_entities as Brand[] | null, domain),
      cited: sources.some((x) => onDomain(x.domain, domain)),
      citedUrls: uniqueUrls(sources.map((x) => x.url)),
      answerExcerpt: excerpt(r.markdown),
    }
  }
  if (engine === 'google_ai_overview') {
    const env = await d.gateway.call({
      endpoint: 'ai_optimization.llm_mentions.search.live',
      request: {
        method: 'POST',
        path: '/v3/ai_optimization/llm_mentions/search/live',
        body: [{ target: [{ keyword: q.question, search_scope: ['question'] }], location_code: q.locationCode, language_code: q.languageCode, platform: 'google', limit: 10 }],
      },
      paid: true,
      period: week,
    })
    const items = ((resultOf(env)?.items as Record<string, unknown>[] | null) ?? [])
    const item = items.find((i) => typeof i.question === 'string' && sameQuestion(i.question, q.question))
    if (!item) return noData(q, engine, week)
    const sources = (item.sources as Source[] | null) ?? []
    return {
      questionId: q.id, engine, week, status: 'answered',
      model: typeof item.model_name === 'string' ? item.model_name : null,
      mentioned: mentionedBy(item.brand_entities as Brand[] | null, domain),
      cited: sources.some((x) => onDomain(x.domain, domain)),
      citedUrls: uniqueUrls(sources.map((x) => x.url)),
      answerExcerpt: excerpt(item.answer),
    }
  }
  // chat_gpt_responses: LLM Responses, DataForSEO's model call on the company's own account.
  if (s.llmResponsesModel === null) throw moduleError('invalid_input', 'chat_gpt_responses needs llmResponsesModel in the settings')
  const env = await d.gateway.call({
    endpoint: 'ai_optimization.chat_gpt.llm_responses.live',
    request: {
      method: 'POST',
      path: '/v3/ai_optimization/chat_gpt/llm_responses/live',
      body: [{ user_prompt: q.question, model_name: s.llmResponsesModel, web_search: true }],
    },
    paid: true,
    period: week,
  })
  const r = resultOf(env)
  if (!r) return noData(q, engine, week)
  type Section = { type?: string; text?: string; annotations?: { url?: string | null }[] | null }
  const sections = ((r.items as { sections?: Section[] | null }[] | null) ?? []).flatMap((i) => i.sections ?? []).filter((x) => x.type === 'text')
  const urls = uniqueUrls(sections.flatMap((x) => x.annotations ?? []).map((a) => a.url))
  return {
    questionId: q.id, engine, week, status: 'answered',
    model: typeof r.model_name === 'string' ? r.model_name : null,
    mentioned: null,
    cited: urls.some((u) => onDomain(hostOf(u), domain)),
    citedUrls: urls,
    answerExcerpt: excerpt(sections.map((x) => x.text ?? '').join('\n')),
  }
}

/** Asks this week's GEO questions of every chosen engine (pairs already checked this week are skipped). */
export async function runGeo(d: JobDeps): Promise<{ checked: number }> {
  const s = await d.settings()
  const domain = target(s)
  const week = isoWeek(d.now())
  const questions = await d.store.geoQuestions(true)
  let checked = 0
  for (const engine of s.geoEngines) {
    const done = await d.store.geoCheckedIds(week, engine)
    for (const q of questions) {
      if (done.has(q.id)) continue
      await d.store.saveGeoCheck(await ask(d, s, domain, engine, q, week))
      checked += 1
    }
  }
  return { checked }
}
