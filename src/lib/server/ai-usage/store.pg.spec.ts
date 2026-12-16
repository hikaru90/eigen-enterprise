import { readFileSync } from 'node:fs'
import path from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { attemptError, readAiCalls, readAiUsageRows, readEigenInferenceUsdSince, readFleetAiUsage } from './store'

/**
 * The overview's grouped read and migration 0190's backfill on the test database. Every case
 * runs in a transaction that is rolled back. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe.skipIf(!url)('AI usage (Postgres)', () => {
  let sql: postgres.Sql
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const mia = `aiu_mia_${tag}`
  const bot = `aiu_bot_${tag}`

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
  })
  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: postgres.TransactionSql) => Promise<void>): Promise<void> {
    await expect(
      sql.begin(async (tx) => {
        for (const [id, name, kind] of [
          [mia, 'Mia', 'human'],
          [bot, 'Marketing', 'coworker'],
        ]) {
          await tx`INSERT INTO "user" (id, name, email, kind) VALUES (${id!}, ${name!}, ${`${id}@example.test`}, ${kind!})`
        }
        await fn(tx)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  const call = (
    tx: postgres.TransactionSql,
    userId: string,
    row: { operation?: string; provider?: string; task?: string | null; model?: string | null; cost?: string; base?: string; at?: string; completion?: number; cached?: number | null },
  ) => tx`
    INSERT INTO activity_call_log (user_id, provider, operation, task, model, base_cost_usd, markup_usd, total_cost_usd, prompt_tokens, completion_tokens, cached_tokens, created_at)
    VALUES (${userId}, ${row.provider ?? 'openrouter'}, ${row.operation ?? 'llm.chat.chat.success(attempt=1)'}, ${row.task ?? null},
            ${row.model ?? null}, ${row.base ?? '0'}, '0', ${row.cost ?? '0.5'}, 100, ${row.completion ?? null}, ${row.cached ?? null},
            ${row.at ?? '2026-11-20T12:00:00Z'}::timestamp)
  `

  it('sums every person’s and co-worker’s eigenInference base cost since a moment (the monthly limit)', async () => {
    await inRolledBackTx(async (tx) => {
      const since = new Date('2031-01-01T00:00:00Z')
      await call(tx, mia, { provider: 'platform', base: '1.5', cost: '9', at: '2031-01-01T00:00:00Z' })
      await call(tx, bot, { provider: 'platform', base: '0.25', at: '2031-01-20T00:00:00Z' })
      await call(tx, mia, { provider: 'platform', base: '7', at: '2030-12-31T23:59:59Z' })
      await call(tx, mia, { provider: 'openrouter', base: '7', at: '2031-01-02T00:00:00Z' })
      expect(await readEigenInferenceUsdSince(tx, since)).toBe(1.75)
    })
  })

  it('groups LLM calls by principal, task, model and UTC day, within the period', async () => {
    await inRolledBackTx(async (tx) => {
      await call(tx, mia, { task: 'brain.retrieval_rerank', model: 'm/one' })
      await call(tx, mia, { task: 'brain.retrieval_rerank', model: 'm/one', cost: '0.25', at: '2026-11-20T23:59:59Z' })
      await call(tx, bot, { task: 'coworkers.turn', model: 'm/two', at: '2026-11-21T00:00:00Z' })
      await call(tx, mia, { task: 'brain.retrieval_rerank', at: '2026-11-22T00:00:00Z' })
      // not model calls: tool rows and the graph's
      await call(tx, mia, { provider: 'agent', operation: 'tool_call.x', cost: '0' })
      await call(tx, mia, { provider: 'apache_age', operation: 'cypher', cost: '0' })

      const rows = (await readAiUsageRows(tx, { from: '2026-11-20', to: '2026-11-21' })).filter((r) => r.userId === mia || r.userId === bot)
      expect(rows.sort((a, b) => a.day.localeCompare(b.day))).toEqual([
        { userId: mia, name: 'Mia', kind: 'person', task: 'brain.retrieval_rerank', model: 'm/one', day: '2026-11-20', costUsd: 0.75, calls: 2, promptTokens: 200, completionTokens: 0, cachedTokens: 0, eigenInferenceUsd: 0 },
        { userId: bot, name: 'Marketing', kind: 'coworker', task: 'coworkers.turn', model: 'm/two', day: '2026-11-21', costUsd: 0.5, calls: 1, promptTokens: 100, completionTokens: 0, cachedTokens: 0, eigenInferenceUsd: 0 },
      ])
      const all = (await readAiUsageRows(tx, { from: null, to: null })).filter((r) => r.userId === mia)
      expect(all.reduce((n, r) => n + r.calls, 0)).toBe(3)
    })
  })

  it('each group carries the provider-reported base of its eigenInference calls only (what the hosting invoices from); eigenInference calls show as eigenInference', async () => {
    await inRolledBackTx(async (tx) => {
      await call(tx, mia, { provider: 'platform', task: 'assistant.turn', model: `m/${tag}`, base: '0.001', cost: '0.0012' })
      await call(tx, mia, { provider: 'openrouter', task: 'assistant.turn', model: `m/${tag}`, base: '0.004', cost: '0.0048' })
      const rows = (await readAiUsageRows(tx, { from: '2026-11-20', to: '2026-11-20' })).filter((r) => r.userId === mia)
      // wish 60bd7be2: the eigenInference call names no model; the own-key call keeps its model.
      expect(rows.find((r) => r.model === 'eigenInference')).toMatchObject({ calls: 1, costUsd: 0.0012, eigenInferenceUsd: 0.001 })
      expect(rows.find((r) => r.model === `m/${tag}`)).toMatchObject({ calls: 1, costUsd: 0.0048, eigenInferenceUsd: 0 })
    })
  })

  it('the fleet read: eigenInference calls only (provider platform), per UTC day × task × model from a day on, provider-reported base cost', async () => {
    await inRolledBackTx(async (tx) => {
      const m1 = `m/one-${tag}`
      const m2 = `m/two-${tag}`
      // eigenInference: two people, same day/task/model → one row; base cost, never the box's marked-up total
      await call(tx, mia, { provider: 'platform', task: 'assistant.turn', model: m1, base: '0.001', cost: '0.0012', completion: 10, cached: 40, at: '2026-11-20T00:00:00Z' })
      await call(tx, bot, { provider: 'platform', task: 'assistant.turn', model: m1, base: '0.002', cost: '0.0024', completion: 5, at: '2026-11-20T23:59:59Z' })
      await call(tx, mia, { provider: 'platform', task: null, model: m2, base: '0.0005', cost: '0.0006', at: '2026-11-21T08:00:00Z' })
      // before the from day; BYOK and tool rows on the from day
      await call(tx, mia, { provider: 'platform', task: 'assistant.turn', model: m1, base: '9', at: '2026-11-19T23:59:59Z' })
      await call(tx, mia, { provider: 'openrouter', task: 'assistant.turn', model: m1, base: '9', at: '2026-11-20T12:00:00Z' })
      await call(tx, mia, { provider: 'eurouter', task: 'assistant.turn', model: m2, base: '9', at: '2026-11-20T12:00:00Z' })
      await call(tx, mia, { provider: 'agent', operation: 'tool_call.x', model: m1, at: '2026-11-20T12:00:00Z' })

      const rows = (await readFleetAiUsage(tx, '2026-11-20')).filter((r) => r.model === m1 || r.model === m2)
      expect(rows.sort((a, b) => a.day.localeCompare(b.day))).toEqual([
        { day: '2026-11-20', task: 'assistant.turn', model: m1, calls: 2, promptTokens: 200, completionTokens: 15, cachedTokens: 40, costUsd: 0.003 },
        { day: '2026-11-21', task: null, model: m2, calls: 1, promptTokens: 100, completionTokens: 0, cachedTokens: 0, costUsd: 0.0005 },
      ])
    })
  })

  it('migration 0190 attributes older rows by their exact names and leaves the rest alone', async () => {
    const backfill = readFileSync(path.resolve('drizzle/0190_activity_call_task_model.sql'), 'utf8')
      .split('--> statement-breakpoint')
      .filter((chunk) => /^UPDATE "activity_call_log"/m.test(chunk))
    expect(backfill).toHaveLength(3)

    const cases: [string, string, string | null][] = [
      [mia, 'llm.chat.enrich_thought_bundle.success(attempt=1)', 'memory.enrich_thought_bundle'],
      [mia, 'llm.chat.retrieval_rerank.error(attempt=3)', 'brain.retrieval_rerank'],
      [mia, 'llm.chat.compose_answer.cut_short(attempt=2)', 'brain.compose_answer'],
      [mia, 'llm.chat.durable_agent.success(attempt=1)', 'assistant.turn'],
      [bot, 'llm.chat.durable_agent.success(attempt=1)', 'coworkers.turn'],
      [mia, 'llm.stt.success(attempt=1,model=mistral/voxtral-mini-transcribe-3-0)', 'speech.stt'],
      [mia, 'llm.tts.error(attempt=2,model=qwen/tts)', 'speech.tts'],
      [mia, 'llm.decide.success(attempt=1,model=ovhcloud/clef-flash)', 'decisions.judge'],
      [mia, 'llm.chat.provider-test.success', 'setup.provider_test'],
      [mia, 'llm.chat.chat.success(attempt=1)', null],
      [mia, 'llm.chat.agent_iter_0.success(attempt=1)', null],
      [mia, 'llm.embedding.success(attempt=1)', null],
      [mia, 'llm.chat.enrich_thought_bundle_v2.success(attempt=1)', null],
    ]
    await inRolledBackTx(async (tx) => {
      for (const [userId, operation] of cases) await call(tx, userId, { operation })
      for (const statement of backfill) await tx.unsafe(statement)
      for (const [userId, operation, task] of cases) {
        const [row] = await tx<{ task: string | null }[]>`SELECT task FROM activity_call_log WHERE user_id = ${userId} AND operation = ${operation}`
        expect(row?.task ?? null, operation).toBe(task)
      }
    })
  })
  it('settings.ai_calls: the attempts of a period, newest first, filtered (also by trace), with the error, trace and tokens but never the input', async () => {
    await inRolledBackTx(async (tx) => {
      const question = '7d0c2f4e-5b1a-4e3c-8f6d-2a9b0c1d3e4f'
      const attempt = (
        userId: string,
        r: { at: string; task: string; outcome: string; ms: number; context: string | null; provider?: string; trace?: string; tokens?: [number, number, number] },
      ) => tx`
        INSERT INTO activity_call_log (user_id, provider, operation, task, model, base_cost_usd, markup_usd, total_cost_usd, attempt, outcome, duration_ms, context, created_at,
                                       group_id, prompt_tokens, completion_tokens, cached_tokens)
        VALUES (${userId}, ${r.provider ?? 'platform'}, ${`llm.stt.${r.outcome}(attempt=1,model=mistral/voxtral)`}, ${r.task}, 'mistral/voxtral', '0', '0', '0', 1,
                ${r.outcome}, ${r.ms}, ${r.context}, ${r.at}::timestamp,
                ${r.trace ?? null}::uuid, ${r.tokens?.[0] ?? null}, ${r.tokens?.[1] ?? null}, ${r.tokens?.[2] ?? null})
      `
      await attempt(mia, { at: '2032-03-01T14:49:00Z', task: 'speech.stt', outcome: 'ok', ms: 4000, context: 'input=hello there', trace: question, tokens: [1200, 80, 1024] })
      await attempt(mia, { at: '2032-03-01T14:50:50Z', task: 'speech.stt', outcome: 'error', ms: 150004, context: 'input=format=webm | error=LLM STT request timed out after 150000ms', trace: question })
      await attempt(bot, { at: '2032-03-01T14:51:00Z', task: 'coworkers.turn', outcome: 'error', ms: 10, context: 'error=HTTP 500' })
      await attempt(mia, { at: '2032-03-01T16:00:00Z', task: 'speech.stt', outcome: 'error', ms: 1, context: null })

      const window = { since: '2032-03-01T14:00:00Z', until: '2032-03-01T15:00:00Z', task: null, outcome: null, userId: null, traceId: null, limit: 50 }
      const all = await readAiCalls(tx, window)
      expect(all.map((c) => [c.at, c.name, c.outcome, c.durationMs, c.error])).toEqual([
        ['2032-03-01T14:51:00.000Z', 'Marketing', 'error', 10, 'HTTP 500'],
        ['2032-03-01T14:50:50.000Z', 'Mia', 'error', 150004, 'LLM STT request timed out after 150000ms'],
        ['2032-03-01T14:49:00.000Z', 'Mia', 'ok', 4000, null],
      ])
      expect(all[1]).toMatchObject({ userId: mia, task: 'speech.stt', model: 'eigenInference', attempt: 1, costUsd: 0 })
      expect(JSON.stringify(all)).not.toContain('hello there')
      // Each call's question (trace) and tokens; null when the log has none.
      expect(all.map((c) => [c.traceId, c.promptTokens, c.completionTokens, c.cachedTokens])).toEqual([
        [null, null, null, null],
        [question, null, null, null],
        [question, 1200, 80, 1024],
      ])
      expect((await readAiCalls(tx, { ...window, traceId: question })).map((c) => c.at)).toEqual(['2032-03-01T14:50:50.000Z', '2032-03-01T14:49:00.000Z'])

      const sttErrors = await readAiCalls(tx, { ...window, task: 'speech.stt', outcome: 'error', userId: mia })
      expect(sttErrors.map((c) => c.at)).toEqual(['2032-03-01T14:50:50.000Z'])
      expect(await readAiCalls(tx, { ...window, limit: 1 })).toHaveLength(1)
    })
  })

  it('attemptError keeps only the error part of a logged context', () => {
    expect(attemptError(null)).toBeNull()
    expect(attemptError('input=the transcript')).toBeNull()
    expect(attemptError('error=boom')).toBe('boom')
    expect(attemptError('input=a | error=b | error=c')).toBe('c')
  })
})
