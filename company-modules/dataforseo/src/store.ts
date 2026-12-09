/**
 * What the module keeps in its own tables (migrations/0001_dataforseo.sql). Two implementations:
 * `pgStore` over the module's Postgres connection (src/store-pg.ts) and `memoryStore` for the
 * module's own tests (src/store-memory.ts). Both pass tests/store-contract.ts.
 */

export type KeywordRow = { id: number; keyword: string; locationCode: number; languageCode: string; active: boolean }
export type KeywordInput = { keyword: string; locationCode: number; languageCode: string }

export type SerpTaskRow = { id: string; keywordId: number; day: string; engine: string; depth: number }

export type RankRow = {
  day: string
  keywordId: number
  keyword: string
  locationCode: number
  languageCode: string
  engine: string
  position: number | null
  url: string | null
  depth: number
}

export type VolumeRow = { keywordId: number; keyword: string; year: number; month: number; searchVolume: number | null }

export type GeoQuestionRow = { id: number; question: string; locationCode: number; languageCode: string; active: boolean }
export type GeoQuestionInput = { question: string; locationCode: number; languageCode: string }

export type GeoCheckInput = {
  questionId: number
  engine: string
  week: string
  status: 'answered' | 'no_data'
  model: string | null
  mentioned: boolean | null
  cited: boolean | null
  citedUrls: string[]
  answerExcerpt: string | null
}
export type GeoCheckRow = GeoCheckInput & { question: string; at: string }

export type SpendLine = { endpoint: string; requests: number; costUsd: number }

export type RecordInput = {
  /** The request's hash when its answer is kept in `raw` (null: cost only). */
  hash: string | null
  endpoint: string
  request: unknown
  response: unknown
  cost: number
  at: Date
}

export type Store = {
  rawGet(hash: string): Promise<{ response: unknown } | null>
  /** One request's cost in `spend`, and its answer in `raw` when it has a hash. */
  record(entry: RecordInput): Promise<void>
  spendSince(since: Date): Promise<number>
  /** Spend in [since, until) by endpoint (until null: up to now). */
  spendByEndpoint(since: Date, until: Date | null): Promise<SpendLine[]>

  /** Adds keywords (or makes an untracked one active again); returns them. */
  addKeywords(list: KeywordInput[]): Promise<KeywordRow[]>
  /** Stops tracking; false when there is no such keyword. History stays. */
  deactivateKeyword(id: number): Promise<boolean>
  keywords(onlyActive: boolean): Promise<KeywordRow[]>

  /** Keyword ids with a SERP task posted for `day` × `engine`. */
  postedKeywordIds(day: string, engine: string): Promise<Set<number>>
  addSerpTasks(rows: SerpTaskRow[]): Promise<void>
  pendingSerpTasks(): Promise<SerpTaskRow[]>
  /** Saves a rank and marks its task collected, together. */
  saveRank(task: SerpTaskRow, rank: { position: number | null; url: string | null }): Promise<void>
  rankings(filter: { keywordId?: number; from?: string; to?: string }): Promise<RankRow[]>

  /** Keyword ids with a volume row written at or after `since` (fetched this month). */
  volumeFetchedIds(since: Date): Promise<Set<number>>
  saveVolumes(rows: { keywordId: number; year: number; month: number; searchVolume: number | null }[]): Promise<void>
  volumes(filter: { keywordId?: number }): Promise<VolumeRow[]>

  /** The active question list becomes exactly `list` (others are kept, inactive); returns it. */
  setGeoQuestions(list: GeoQuestionInput[]): Promise<GeoQuestionRow[]>
  geoQuestions(onlyActive: boolean): Promise<GeoQuestionRow[]>
  /** Question ids checked in `week` with `engine`. */
  geoCheckedIds(week: string, engine: string): Promise<Set<number>>
  saveGeoCheck(row: GeoCheckInput): Promise<void>
  geoResults(filter: { week?: string; questionId?: number }): Promise<GeoCheckRow[]>
}

/** Start of the UTC month of `d`. */
export function monthStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
}

/** `YYYY-MM-DD` (UTC). */
export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** `YYYY-MM` (UTC). */
export function utcMonth(d: Date): string {
  return d.toISOString().slice(0, 7)
}

/** ISO 8601 week, `YYYY-Www` (UTC). */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const dow = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - dow)
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}
