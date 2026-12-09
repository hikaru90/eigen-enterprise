import type { ModuleDb, Queryable } from '../vendor/eigen-sdk/module-db.ts'
import type { GeoCheckRow, GeoQuestionRow, KeywordRow, RankRow, SerpTaskRow, SpendLine, Store, VolumeRow } from './store.ts'

/** The store on the module's own tables (migrations/0001_dataforseo.sql), over connectModuleDb(). */
export function pgStore(db: ModuleDb): Store {
  const num = (v: unknown): number => Number(v)
  const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
  const keywordRow = (r: Record<string, unknown>): KeywordRow => ({
    id: num(r.id),
    keyword: String(r.keyword),
    locationCode: num(r.location_code),
    languageCode: String(r.language_code),
    active: r.active === true,
  })
  const questionRow = (r: Record<string, unknown>): GeoQuestionRow => ({
    id: num(r.id),
    question: String(r.question),
    locationCode: num(r.location_code),
    languageCode: String(r.language_code),
    active: r.active === true,
  })
  const taskRow = (r: Record<string, unknown>): SerpTaskRow => ({
    id: String(r.id),
    keywordId: num(r.keyword_id),
    day: day(r.day),
    engine: String(r.engine),
    depth: num(r.depth),
  })

  const upsertKeyword = async (q: Queryable, k: { keyword: string; locationCode: number; languageCode: string }) =>
    keywordRow(
      (
        await q.query(
          `INSERT INTO keyword (keyword, location_code, language_code) VALUES ($1, $2, $3)
           ON CONFLICT (keyword, location_code, language_code) DO UPDATE SET active = true
           RETURNING id, keyword, location_code, language_code, active`,
          [k.keyword, k.locationCode, k.languageCode],
        )
      ).rows[0]!,
    )

  return {
    async rawGet(hash) {
      const { rows } = await db.query('SELECT response FROM raw WHERE hash = $1', [hash])
      return rows[0] ? { response: rows[0].response } : null
    },
    async record(e) {
      await db.transaction(async (tx) => {
        if (e.hash !== null) {
          await tx.query(
            `INSERT INTO raw (hash, endpoint, request, response, cost, at) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6)
             ON CONFLICT (hash) DO NOTHING`,
            [e.hash, e.endpoint, JSON.stringify(e.request ?? null), JSON.stringify(e.response), e.cost, e.at],
          )
        }
        await tx.query('INSERT INTO spend (endpoint, cost, at) VALUES ($1, $2, $3)', [e.endpoint, e.cost, e.at])
      })
    },
    async spendSince(since) {
      const { rows } = await db.query('SELECT coalesce(sum(cost), 0)::text AS total FROM spend WHERE at >= $1', [since])
      return num(rows[0]!.total)
    },
    async spendByEndpoint(since, until) {
      const { rows } = await db.query(
        `SELECT endpoint, count(*)::int AS requests, sum(cost)::text AS cost FROM spend
         WHERE at >= $1 AND ($2::timestamptz IS NULL OR at < $2) GROUP BY endpoint ORDER BY endpoint`,
        [since, until],
      )
      return rows.map((r): SpendLine => ({ endpoint: String(r.endpoint), requests: num(r.requests), costUsd: num(r.cost) }))
    },

    async addKeywords(list) {
      return db.transaction(async (tx) => {
        const out: KeywordRow[] = []
        for (const k of list) out.push(await upsertKeyword(tx, k))
        return out
      })
    },
    async deactivateKeyword(id) {
      const { rowCount } = await db.query('UPDATE keyword SET active = false WHERE id = $1', [id])
      return (rowCount ?? 0) > 0
    },
    async keywords(onlyActive) {
      const { rows } = await db.query(
        `SELECT id, keyword, location_code, language_code, active FROM keyword ${onlyActive ? 'WHERE active' : ''} ORDER BY id`,
      )
      return rows.map(keywordRow)
    },

    async postedKeywordIds(d, engine) {
      const { rows } = await db.query('SELECT keyword_id FROM serp_task WHERE day = $1 AND engine = $2', [d, engine])
      return new Set(rows.map((r) => num(r.keyword_id)))
    },
    async addSerpTasks(list) {
      await db.transaction(async (tx) => {
        for (const t of list) {
          await tx.query('INSERT INTO serp_task (id, keyword_id, day, engine, depth) VALUES ($1, $2, $3, $4, $5)', [t.id, t.keywordId, t.day, t.engine, t.depth])
        }
      })
    },
    async pendingSerpTasks() {
      const { rows } = await db.query('SELECT id, keyword_id, day::text AS day, engine, depth FROM serp_task WHERE collected_at IS NULL ORDER BY posted_at, id')
      return rows.map(taskRow)
    },
    async saveRank(task, rank) {
      await db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO rank (day, keyword_id, engine, position, url, depth, task_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (day, keyword_id, engine) DO UPDATE SET position = EXCLUDED.position, url = EXCLUDED.url, depth = EXCLUDED.depth, task_id = EXCLUDED.task_id, at = now()`,
          [task.day, task.keywordId, task.engine, rank.position, rank.url, task.depth, task.id],
        )
        await tx.query('UPDATE serp_task SET collected_at = now() WHERE id = $1', [task.id])
      })
    },
    async rankings(f) {
      const { rows } = await db.query(
        `SELECT r.day::text AS day, r.keyword_id, k.keyword, k.location_code, k.language_code, r.engine, r.position, r.url, r.depth
         FROM rank r JOIN keyword k ON k.id = r.keyword_id
         WHERE ($1::bigint IS NULL OR r.keyword_id = $1) AND ($2::date IS NULL OR r.day >= $2) AND ($3::date IS NULL OR r.day <= $3)
         ORDER BY r.day DESC, r.keyword_id`,
        [f.keywordId ?? null, f.from ?? null, f.to ?? null],
      )
      return rows.map(
        (r): RankRow => ({
          day: day(r.day),
          keywordId: num(r.keyword_id),
          keyword: String(r.keyword),
          locationCode: num(r.location_code),
          languageCode: String(r.language_code),
          engine: String(r.engine),
          position: r.position === null ? null : num(r.position),
          url: r.url === null ? null : String(r.url),
          depth: num(r.depth),
        }),
      )
    },

    async volumeFetchedIds(since) {
      const { rows } = await db.query('SELECT DISTINCT keyword_id FROM volume WHERE at >= $1', [since])
      return new Set(rows.map((r) => num(r.keyword_id)))
    },
    async saveVolumes(list) {
      await db.transaction(async (tx) => {
        for (const v of list) {
          await tx.query(
            `INSERT INTO volume (keyword_id, year, month, search_volume) VALUES ($1, $2, $3, $4)
             ON CONFLICT (keyword_id, year, month) DO UPDATE SET search_volume = EXCLUDED.search_volume, at = now()`,
            [v.keywordId, v.year, v.month, v.searchVolume],
          )
        }
      })
    },
    async volumes(f) {
      const { rows } = await db.query(
        `SELECT v.keyword_id, k.keyword, v.year, v.month, v.search_volume FROM volume v JOIN keyword k ON k.id = v.keyword_id
         WHERE ($1::bigint IS NULL OR v.keyword_id = $1) ORDER BY v.keyword_id, v.year DESC, v.month DESC`,
        [f.keywordId ?? null],
      )
      return rows.map(
        (r): VolumeRow => ({
          keywordId: num(r.keyword_id),
          keyword: String(r.keyword),
          year: num(r.year),
          month: num(r.month),
          searchVolume: r.search_volume === null ? null : num(r.search_volume),
        }),
      )
    },

    async setGeoQuestions(list) {
      return db.transaction(async (tx) => {
        await tx.query('UPDATE geo_question SET active = false WHERE active')
        const out: GeoQuestionRow[] = []
        for (const q of list) {
          const { rows } = await tx.query(
            `INSERT INTO geo_question (question, location_code, language_code) VALUES ($1, $2, $3)
             ON CONFLICT (question, location_code, language_code) DO UPDATE SET active = true
             RETURNING id, question, location_code, language_code, active`,
            [q.question, q.locationCode, q.languageCode],
          )
          out.push(questionRow(rows[0]!))
        }
        return out
      })
    },
    async geoQuestions(onlyActive) {
      const { rows } = await db.query(
        `SELECT id, question, location_code, language_code, active FROM geo_question ${onlyActive ? 'WHERE active' : ''} ORDER BY id`,
      )
      return rows.map(questionRow)
    },
    async geoCheckedIds(week, engine) {
      const { rows } = await db.query('SELECT question_id FROM geo_check WHERE week = $1 AND engine = $2', [week, engine])
      return new Set(rows.map((r) => num(r.question_id)))
    },
    async saveGeoCheck(c) {
      await db.query(
        `INSERT INTO geo_check (question_id, engine, week, status, model, mentioned, cited, cited_urls, answer_excerpt)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
         ON CONFLICT (question_id, engine, week) DO UPDATE SET status = EXCLUDED.status, model = EXCLUDED.model,
           mentioned = EXCLUDED.mentioned, cited = EXCLUDED.cited, cited_urls = EXCLUDED.cited_urls,
           answer_excerpt = EXCLUDED.answer_excerpt, at = now()`,
        [c.questionId, c.engine, c.week, c.status, c.model, c.mentioned, c.cited, JSON.stringify(c.citedUrls), c.answerExcerpt],
      )
    },
    async geoResults(f) {
      const { rows } = await db.query(
        `SELECT c.question_id, q.question, c.engine, c.week, c.status, c.model, c.mentioned, c.cited, c.cited_urls, c.answer_excerpt, c.at::text AS at
         FROM geo_check c JOIN geo_question q ON q.id = c.question_id
         WHERE ($1::text IS NULL OR c.week = $1) AND ($2::bigint IS NULL OR c.question_id = $2)
         ORDER BY c.week DESC, c.question_id, c.engine`,
        [f.week ?? null, f.questionId ?? null],
      )
      return rows.map(
        (r): GeoCheckRow => ({
          questionId: num(r.question_id),
          question: String(r.question),
          engine: String(r.engine),
          week: String(r.week),
          status: r.status === 'no_data' ? 'no_data' : 'answered',
          model: r.model === null ? null : String(r.model),
          mentioned: r.mentioned === null ? null : r.mentioned === true,
          cited: r.cited === null ? null : r.cited === true,
          citedUrls: (r.cited_urls as string[]) ?? [],
          answerExcerpt: r.answer_excerpt === null ? null : String(r.answer_excerpt),
          at: String(r.at),
        }),
      )
    },
  }
}
