import type { WikiWriteRequest } from './compile'
import { randomUUID } from 'node:crypto'
import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { reportToBrain } from '$lib/server/brain/intake/port'
import { sealPlainBrainItems } from '$lib/server/brain/intake/store'
import type { BrainItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { fileAnswer, WikiFileRefused, type WikiFileDeps } from './file-answer'
import { renderPage } from './markdown'
import { wikiHistory, wikiIndex, wikiLog, wikiRead } from './read'
import { embedStalePages, wikiSearch } from './search'
import { writePage } from './store'
import { wikiTurnContext } from './turn-context'

/**
 * The wiki's query path on the test database (plan/phase-brain-wiki.md W4): search (lexical +
 * vector + RRF), citations through pages to sources, filing answers back, the turn context. Every
 * case runs in a rolled-back transaction. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

/** A 1536-dim unit vector along `axis` (deterministic fake embeddings). */
const axis = (n: number) => Array.from({ length: 1536 }, (_, i) => (i === n ? 1 : 0))

describe.skipIf(!url)('company wiki query path (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
    await sealPlainBrainItems(db)
  })
  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: AppDatabase) => Promise<void>): Promise<void> {
    try {
      await db.transaction(async (tx) => {
        // The wiki is company-wide: wiki pg specs (compile, lint, query) take turns, never interleave.
        await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('brain-wiki-pg-spec'))`)
        await tx.execute(dsql`delete from brain_wiki_citation`)
        await tx.execute(dsql`delete from brain_wiki_revision`)
        await tx.execute(dsql`delete from brain_wiki_page_embedding`)
        await tx.execute(dsql`delete from brain_wiki_page`)
        await fn(tx as unknown as AppDatabase)
        throw new Rollback()
      })
    } catch (err) {
      if (!(err instanceof Rollback)) throw err
      return
    }
    throw new Error('the transaction was not rolled back')
  }

  const item = (sourceId: string, over: Partial<BrainItem> = {}): BrainItem => ({
    sourceModule: 'drive',
    sourceKind: 'file',
    sourceId: `${sourceId}_${tag}`,
    version: 5,
    ownerUserId: `wq_owner_${tag}`,
    audience: { kind: 'company' },
    title: sourceId,
    text: `${sourceId} text`,
    occurredAt: new Date('2026-12-01T10:00:00Z'),
    ref: `/drive/${sourceId}`,
    ...over,
  })

  async function idOf(tx: AppDatabase, sourceId: string): Promise<string> {
    const rows = await tx.execute<{ id: string }>(dsql`select id from brain_item where source_id = ${`${sourceId}_${tag}`}`)
    return rows[0]!.id
  }

  /** Two company items, one DM; pages: overview, Acme (cites acme), pricing (cites pricing). */
  async function seed(tx: AppDatabase) {
    await reportToBrain(
      [
        { op: 'upsert', item: item('acme', { title: 'Acme customer file', text: 'Acme buys 40 seats.' }) },
        { op: 'upsert', item: item('pricing', { title: 'Pricing memo', text: 'We charge 30 EUR per seat.' }) },
        { op: 'upsert', item: item('dm', { sourceModule: 'messages', sourceKind: 'message', title: 'DM', text: 'secret', audience: { kind: 'members', userIds: ['a', 'b'] } }) },
      ],
      tx,
    )
    const ids = { acme: await idOf(tx, 'acme'), pricing: await idOf(tx, 'pricing'), dm: await idOf(tx, 'dm') }
    const w = (slug: string, kind: 'company' | 'stakeholder' | 'outcome', title: string, line: string, text: string, cites: string[]) =>
      writePage(tx, { slug, kind, title, indexLine: line, body: renderPage(title, [{ anchor: 'facts', heading: 'Facts', text, cites }]), entityKey: null, cause: 'ingest', item: null, runId: randomUUID(), costUsd: null })
    await w('company', 'company', 'Company overview', 'What we do.', 'We sell seats of our software.', [ids.acme, ids.pricing])
    await w('stakeholder/acme', 'stakeholder', 'Acme', 'Acme, our first enterprise customer.', 'Acme is a customer with 40 seats.', [ids.acme])
    await w('outcome/pricing', 'outcome', 'Pricing', 'What a seat costs.', 'A seat costs 30 EUR per month.', [ids.pricing])
    return ids
  }

  it('reads pages with each section’s cited sources (module, kind, id, ref, title)', async () => {
    await inRolledBackTx(async (tx) => {
      const ids = await seed(tx)
      const [acme] = await wikiRead(tx, ['stakeholder/acme'])
      expect(acme!.sections).toEqual([
        { anchor: 'facts', heading: 'Facts', sources: [{ itemId: ids.acme, sourceModule: 'drive', sourceKind: 'file', sourceId: `acme_${tag}`, citedVersion: 5, ref: '/drive/acme', title: 'Acme customer file' }] },
      ])
    })
  })

  it('the index by kind lists one kind only (the second level of a large index)', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      const idx = await wikiIndex(tx, { kind: 'outcome' })
      expect(idx.pages).toBe(1)
      expect(idx.groups.map((g) => g.kind)).toEqual(['outcome'])
    })
  })

  it('search fuses lexical and vector ranks; stale embeddings are refreshed by the embed pass', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      const embed = vi.fn(async (texts: string[]) => texts.map((t) => axis(t.startsWith('Acme') ? 1 : t.startsWith('Pricing') ? 2 : 3)))
      expect(await embedStalePages(tx, embed, 32)).toBe(3)
      expect(await embedStalePages(tx, embed, 32)).toBe(0)
      // Lexical "seat" matches all; the vector points at pricing: pricing ranks first.
      const hits = await wikiSearch(tx, 'what does a seat cost', 5, { embedQuery: async () => axis(2) })
      expect(hits[0]).toMatchObject({ slug: 'outcome/pricing', vectorRank: 1 })
      expect(hits[0]!.lexicalRank).not.toBeNull()
      // Vector only (no lexical match): still found.
      const vec = await wikiSearch(tx, 'zzzz qqqq', 5, { embedQuery: async () => axis(1) })
      expect(vec[0]).toMatchObject({ slug: 'stakeholder/acme', lexicalRank: null, vectorRank: 1 })
      // A new page version makes its embedding stale: it drops out of the vector arm until re-embedded.
      await tx.execute(dsql`update brain_wiki_page set version = version + 1 where slug = 'stakeholder/acme'`)
      const stale = await wikiSearch(tx, 'zzzz qqqq', 5, { embedQuery: async () => axis(1) })
      expect(stale.map((h) => h.slug)).not.toContain('stakeholder/acme')
      expect(await embedStalePages(tx, embed, 32)).toBe(1)
    })
  })

  it('embeds pages per cause: a page a reply\'s change rewrote under that reply\'s trace, the rest outside any trace', async () => {
    await inRolledBackTx(async (tx) => {
      const { getCurrentTraceGroupId, runWithTrace } = await import('$lib/server/activity/trace-context')
      await seed(tx)
      const reply = randomUUID()
      // The reply changes Acme's file: the report records the reply as the item's cause.
      await runWithTrace(reply, () => reportToBrain({ op: 'upsert', item: item('acme', { version: 6, text: 'Acme buys 50 seats.' }) }, tx))
      const acmeId = await idOf(tx, 'acme')
      await writePage(tx, { slug: 'stakeholder/acme', kind: 'stakeholder', title: 'Acme', indexLine: 'Acme.', body: renderPage('Acme', [{ anchor: 'facts', heading: 'Facts', text: 'Acme has 50 seats.', cites: [acmeId] }]), entityKey: null, cause: 'ingest', item: { id: acmeId, version: 6 }, runId: randomUUID(), costUsd: null })
      const calls: { trace: string | undefined; texts: string[] }[] = []
      const embed = vi.fn(async (texts: string[]) => {
        calls.push({ trace: getCurrentTraceGroupId(), texts })
        return texts.map(() => axis(1))
      })
      expect(await embedStalePages(tx, embed, 32)).toBe(3)
      expect(calls).toHaveLength(2)
      expect(calls.find((c) => c.trace === reply)!.texts).toHaveLength(1)
      expect(calls.find((c) => c.trace === undefined)!.texts).toHaveLength(2)

      // The item moves on under another reply: the page's current version (still compiled from version 6)
      // is not that reply's work — the item's cause now is version 7's — so it has no known cause.
      await runWithTrace(randomUUID(), () => reportToBrain({ op: 'upsert', item: item('acme', { version: 7 }) }, tx))
      await tx.execute(dsql`delete from brain_wiki_page_embedding where page_id = (select id from brain_wiki_page where slug = 'stakeholder/acme')`)
      calls.length = 0
      expect(await embedStalePages(tx, embed, 32)).toBe(1)
      expect(calls).toEqual([{ trace: undefined, texts: [expect.any(String)] }])
    })
  })

  it('search finds sealed pages lexically (title, index line and body opened, ranked in the query); no plaintext page text is stored or indexed', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      // No embeddings at all: the lexical arm alone, over opened text.
      const byLine = await wikiSearch(tx, 'enterprise', 5, { embedQuery: async () => axis(9) })
      expect(byLine.map((h) => h.slug)).toEqual(['stakeholder/acme'])
      expect(byLine[0]).toMatchObject({ title: 'Acme', indexLine: 'Acme, our first enterprise customer.', lexicalRank: 1, vectorRank: null })
      // A word only in a body.
      expect((await wikiSearch(tx, 'month', 5, { embedQuery: async () => axis(9) })).map((h) => h.slug)).toEqual(['outcome/pricing'])
      // At rest: no column of any wiki table holds the page text in plain.
      const plain = ['enterprise customer', 'Acme is a customer', '30 EUR per month', 'What a seat costs', 'Company overview']
      for (const table of ['brain_wiki_page', 'brain_wiki_revision', 'brain_wiki_page_embedding']) {
        const rows = await tx.execute<{ r: string }>(dsql`select row_to_json(t)::text as r from ${dsql.identifier(table)} t`)
        for (const { r } of rows) for (const p of plain) expect(r).not.toContain(p)
      }
      // No stored or indexed tsvector over page text.
      const ts = await tx.execute<{ c: number }>(dsql`select count(*)::int as c from information_schema.columns where table_name like 'brain_wiki%' and data_type = 'tsvector'`)
      expect(Number(ts[0]!.c)).toBe(0)
      const idx = await tx.execute<{ indexdef: string }>(dsql`select indexdef from pg_indexes where tablename like 'brain_wiki%'`)
      for (const { indexdef } of idx) expect(indexdef).not.toMatch(/tsvector/i)
    })
  })

  function fileDeps(tx: AppDatabase, worthy = true) {
    const write = vi.fn(async (req: WikiWriteRequest) => ({
      costUsd: 0.003,
      output: { title: 'Seat pricing for enterprise customers', index_line: 'What enterprise customers pay per seat.', sections: [{ anchor: 'answer', heading: 'What they pay', text: 'Acme pays 30 EUR per seat; see [[outcome/pricing]].', cites: req.cites }] },
    }))
    const deps: WikiFileDeps = { db: tx, worthy: vi.fn(async () => worthy), write }
    return deps as WikiFileDeps & { write: typeof write; worthy: ReturnType<typeof vi.fn> }
  }

  it('refuses to file an answer citing a source not shared with the whole company — before any model call', async () => {
    await inRolledBackTx(async (tx) => {
      const ids = await seed(tx)
      const d = fileDeps(tx)
      await expect(fileAnswer({ question: 'q', answer: 'a', citations: [{ page: 'stakeholder/acme' }, { item: ids.dm }] }, d)).rejects.toBeInstanceOf(WikiFileRefused)
      await expect(fileAnswer({ question: 'q', answer: 'a', citations: [{ page: 'nope/missing' }] }, d)).rejects.toThrow(/Not wiki pages/)
      await expect(fileAnswer({ question: 'q', answer: 'a', citations: [] }, d)).rejects.toBeInstanceOf(WikiFileRefused)
      expect(d.worthy).not.toHaveBeenCalled()
      expect(d.write).not.toHaveBeenCalled()
    })
  })

  it('a non-durable answer is not filed (Clef said no; no model write)', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      const d = fileDeps(tx, false)
      expect(await fileAnswer({ question: 'q', answer: 'a', citations: [{ page: 'outcome/pricing' }] }, d)).toEqual({ filed: false, reason: 'not_durable' })
      expect(d.write).not.toHaveBeenCalled()
    })
  })

  it('files a durable answer as a topic page citing the sources behind the cited pages; revision filed_answer, log query-filed', async () => {
    await inRolledBackTx(async (tx) => {
      const ids = await seed(tx)
      const d = fileDeps(tx)
      const r = await fileAnswer({ question: 'What does Acme pay?', answer: 'Acme pays 30 EUR per seat.', citations: [{ page: 'stakeholder/acme' }, { item: ids.pricing }] }, d)
      expect(r).toEqual({ filed: true, slug: 'topic/seat-pricing-for-enterprise-customers', created: true })
      const req = d.write.mock.calls[0]![0]
      expect(req.mode).toBe('file')
      expect(new Set(req.cites)).toEqual(new Set([ids.acme, ids.pricing]))
      expect(req.answer).toEqual({ question: 'What does Acme pay?', answer: 'Acme pays 30 EUR per seat.' })
      const [page] = await wikiRead(tx, [r.filed ? r.slug : ''])
      expect(page!.kind).toBe('topic')
      expect(page!.sections[0]!.sources.map((s) => s.itemId).sort()).toEqual([ids.acme, ids.pricing].sort())
      expect((await wikiHistory(tx, page!.slug))!.map((h) => h.cause)).toEqual(['filed_answer'])
      expect((await wikiLog(tx, 1))[0]!.op).toBe('query-filed')
      // Filed again under the same title: the page is updated, not duplicated.
      expect(await fileAnswer({ question: 'again', answer: 'again', citations: [{ item: ids.acme }] }, d)).toEqual({ filed: true, slug: page!.slug, created: false })
    })
  })

  it('the turn context carries the overview page and the index', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      const ctx = await wikiTurnContext(tx)
      expect(ctx.mode).toBe('full')
      expect(ctx.markdown).toContain('We sell seats of our software.')
      expect(ctx.markdown).toContain('[[stakeholder/acme]]')
    })
  })
})
