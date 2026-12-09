import type {
  GeoCheckRow,
  GeoQuestionRow,
  KeywordRow,
  RankRow,
  SerpTaskRow,
  Store,
  VolumeRow,
} from './store.ts'

/** The store in memory, for the module's tests; same behaviour as store-pg.ts (tests/store-contract.ts). */
/** `now` stamps rows the way Postgres's now() does (tests pass a clock). */
export function memoryStore(now: () => Date = () => new Date()): Store & { spendRows: { endpoint: string; cost: number; at: Date }[] } {
  const raw = new Map<string, { response: unknown }>()
  const spendRows: { endpoint: string; cost: number; at: Date }[] = []
  const keywords: KeywordRow[] = []
  const tasks: (SerpTaskRow & { collected: boolean })[] = []
  const ranks: Omit<RankRow, 'keyword' | 'locationCode' | 'languageCode'>[] = []
  const volumes = new Map<string, { keywordId: number; year: number; month: number; searchVolume: number | null; at: Date }>()
  const questions: GeoQuestionRow[] = []
  const checks: (Omit<GeoCheckRow, 'question'>)[] = []
  const kw = (id: number) => keywords.find((k) => k.id === id)!
  const clone = <T>(v: T): T => structuredClone(v)

  return {
    spendRows,
    async rawGet(hash) {
      const r = raw.get(hash)
      return r ? clone(r) : null
    },
    async record(e) {
      if (e.hash !== null && !raw.has(e.hash)) raw.set(e.hash, { response: clone(e.response) })
      spendRows.push({ endpoint: e.endpoint, cost: e.cost, at: e.at })
    },
    async spendSince(since) {
      return spendRows.filter((r) => r.at >= since).reduce((s, r) => s + r.cost, 0)
    },
    async spendByEndpoint(since, until) {
      const by = new Map<string, { requests: number; costUsd: number }>()
      for (const r of spendRows.filter((x) => x.at >= since && (until === null || x.at < until))) {
        const line = by.get(r.endpoint) ?? { requests: 0, costUsd: 0 }
        line.requests += 1
        line.costUsd += r.cost
        by.set(r.endpoint, line)
      }
      return [...by.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([endpoint, l]) => ({ endpoint, ...l }))
    },

    async addKeywords(list) {
      const out: KeywordRow[] = []
      for (const k of list) {
        let row = keywords.find((x) => x.keyword === k.keyword && x.locationCode === k.locationCode && x.languageCode === k.languageCode)
        if (row) row.active = true
        else {
          row = { id: keywords.length + 1, ...k, active: true }
          keywords.push(row)
        }
        out.push(clone(row))
      }
      return out
    },
    async deactivateKeyword(id) {
      const row = keywords.find((k) => k.id === id)
      if (!row) return false
      row.active = false
      return true
    },
    async keywords(onlyActive) {
      return clone(keywords.filter((k) => !onlyActive || k.active))
    },

    async postedKeywordIds(day, engine) {
      return new Set(tasks.filter((t) => t.day === day && t.engine === engine).map((t) => t.keywordId))
    },
    async addSerpTasks(rows) {
      for (const r of rows) tasks.push({ ...r, collected: false })
    },
    async pendingSerpTasks() {
      return tasks.filter((t) => !t.collected).map(({ collected: _c, ...t }) => clone(t))
    },
    async saveRank(task, rank) {
      const i = ranks.findIndex((r) => r.day === task.day && r.keywordId === task.keywordId && r.engine === task.engine)
      const row = { day: task.day, keywordId: task.keywordId, engine: task.engine, position: rank.position, url: rank.url, depth: task.depth }
      if (i >= 0) ranks[i] = row
      else ranks.push(row)
      const t = tasks.find((x) => x.id === task.id)
      if (t) t.collected = true
    },
    async rankings(f) {
      return ranks
        .filter((r) => (f.keywordId === undefined || r.keywordId === f.keywordId) && (f.from === undefined || r.day >= f.from) && (f.to === undefined || r.day <= f.to))
        .map((r) => {
          const k = kw(r.keywordId)
          return { ...r, keyword: k.keyword, locationCode: k.locationCode, languageCode: k.languageCode }
        })
        .sort((a, b) => (a.day === b.day ? a.keywordId - b.keywordId : a.day < b.day ? 1 : -1))
    },

    async volumeFetchedIds(since) {
      return new Set([...volumes.values()].filter((v) => v.at >= since).map((v) => v.keywordId))
    },
    async saveVolumes(rows) {
      for (const r of rows) volumes.set(`${r.keywordId}:${r.year}:${r.month}`, { ...r, at: now() })
    },
    async volumes(f) {
      return [...volumes.values()]
        .filter((v) => f.keywordId === undefined || v.keywordId === f.keywordId)
        .map(({ at: _at, ...v }): VolumeRow => ({ ...v, keyword: kw(v.keywordId).keyword }))
        .sort((a, b) => a.keywordId - b.keywordId || b.year - a.year || b.month - a.month)
    },

    async setGeoQuestions(list) {
      for (const q of questions) q.active = false
      const out: GeoQuestionRow[] = []
      for (const q of list) {
        let row = questions.find((x) => x.question === q.question && x.locationCode === q.locationCode && x.languageCode === q.languageCode)
        if (row) row.active = true
        else {
          row = { id: questions.length + 1, ...q, active: true }
          questions.push(row)
        }
        out.push(clone(row))
      }
      return out
    },
    async geoQuestions(onlyActive) {
      return clone(questions.filter((q) => !onlyActive || q.active))
    },
    async geoCheckedIds(week, engine) {
      return new Set(checks.filter((c) => c.week === week && c.engine === engine).map((c) => c.questionId))
    },
    async saveGeoCheck(row) {
      const i = checks.findIndex((c) => c.questionId === row.questionId && c.engine === row.engine && c.week === row.week)
      const full = { ...clone(row), at: now().toISOString() }
      if (i >= 0) checks[i] = full
      else checks.push(full)
    },
    async geoResults(f) {
      return checks
        .filter((c) => (f.week === undefined || c.week === f.week) && (f.questionId === undefined || c.questionId === f.questionId))
        .map((c) => ({ ...clone(c), question: questions.find((q) => q.id === c.questionId)!.question }))
        .sort((a, b) => (a.week === b.week ? a.questionId - b.questionId || (a.engine < b.engine ? -1 : 1) : a.week < b.week ? 1 : -1))
    },
  }
}
