import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { markProcessed, nextItemsFor, reportToBrain } from '$lib/server/brain/intake/port'
import { sealPlainBrainItems } from '$lib/server/brain/intake/store'
import type { BrainItem, BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { teamQuestionAnswers, teamQuestions } from '$lib/server/db/team-questions.schema'
import { compileItem, syncPeoplePages, type WikiCompileDeps, type WikiJev, type WikiWriteRequest } from './compile'
import { correctWiki } from './correct'
import { lintWiki, type WikiLintDeps, type WikiLintJev } from './lint'
import { parsePage, renderPage } from './markdown'
import { wikiHistory, wikiLog, wikiRead } from './read'
import { hintEntityResolver } from './resolver'
import { livePages, rebuildWiki, revertPage, writePage } from './store'

/**
 * The wiki's nightly lint, corrections and revert on the test database (plan/phase-brain-wiki.md
 * W5), Jev and the model write faked at their seams. Every case runs in a rolled-back transaction.
 */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe.skipIf(!url)('company wiki lint + corrections (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const anna = `wl_anna_${tag}`
  const owner = `wl_owner_${tag}`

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
        // The wiki is company-wide: wiki pg specs (compile, lint) take turns, never interleave.
        await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('brain-wiki-pg-spec'))`)
        await tx.execute(dsql`delete from brain_wiki_citation`)
        await tx.execute(dsql`delete from brain_wiki_revision`)
        await tx.execute(dsql`delete from brain_wiki_alias`)
        await tx.execute(dsql`delete from brain_wiki_lint_mark`)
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
    sourceModule: 'memory',
    sourceKind: 'document',
    sourceId: `${sourceId}_${tag}`,
    version: 10,
    ownerUserId: anna,
    audience: { kind: 'company' },
    title: sourceId,
    text: `${sourceId} text`,
    occurredAt: new Date('2026-12-01T10:00:00Z'),
    ref: `/m/memory/${sourceId}`,
    ...over,
  })

  async function idOf(tx: AppDatabase, sourceId: string): Promise<string> {
    return (await tx.execute<{ id: string }>(dsql`select id from brain_item where source_id = ${`${sourceId}_${tag}`}`))[0]!.id
  }

  async function page(tx: AppDatabase, slug: string, title: string, sections: { anchor: string; heading: string; text: string; cites: string[] }[], kind = slug.split('/')[0] as never) {
    await writePage(tx, { slug, kind, title, indexLine: `${title}.`, body: renderPage(title, sections), entityKey: null, cause: 'ingest', item: null, runId: crypto.randomUUID(), costUsd: null })
  }

  /** Lint fakes: no contradictions, nothing deserves a page, no gaps — unless a case says otherwise. */
  function lintFakes(over: Partial<WikiLintJev> = {}) {
    const jev: WikiLintJev = {
      deservesPage: vi.fn(async (inputs) => inputs.map(() => false)),
      contradicts: vi.fn(async (_it, claims) => claims.map(() => 'consistent' as const)),
      gap: vi.fn(async (inputs) => inputs.map(() => 'none' as const)),
      ...over,
    }
    // Rewrites every asked section from the sources it was given, dropping links that are no page.
    const write = vi.fn(async (req: WikiWriteRequest) => {
      if (req.page.slug === null) {
        return { costUsd: 0.01, output: { title: 'Northwind', index_line: 'Northwind, a partner.', sections: [{ anchor: 'overview', heading: 'Overview', text: req.sources.map((s) => s.text).join(' '), cites: req.cites }] } }
      }
      const current = 'sections' in req.page ? req.page.sections : []
      return {
        costUsd: 0.01,
        output: {
          index_line: `${req.page.slug} (linted)`,
          sections: req.rewrite.map((anchor) => {
            const s = current.find((x) => x.anchor === anchor)!
            const verdict = req.contradictions.find((c) => c.anchor === anchor)?.verdict
            const ids = verdict ? [...new Set([...s.cites, ...req.sources.map((x) => x.id)])] : s.cites
            const text = req.sources.filter((x) => ids.includes(x.id)).map((x) => x.text).join(' ')
            return { anchor, heading: s.heading, text: verdict ? `${text} (*${verdict === 'supersedes' ? 'superseded' : 'disputed'}* older claim)` : text, cites: ids }
          }),
        },
      }
    })
    const ask = vi.fn(async (_q: { toUserId: string; text: string; tags: string[] }) => {})
    return { jev, write, ask }
  }

  const lintDeps = (tx: AppDatabase, f: ReturnType<typeof lintFakes>, night = '2026-12-03'): WikiLintDeps => ({ db: tx, jev: f.jev, write: f.write, ask: f.ask, askerId: owner, night })

  async function assertEverySectionCitesALiveItem(tx: AppDatabase) {
    for (const p of (await livePages(tx)).filter((x) => x.kind !== 'person' && x.kind !== 'role')) {
      for (const s of parsePage(p.body).sections) {
        const live = await tx.execute<{ n: number }>(
          dsql`select count(*)::int as n from brain_item where id = any(${`{${s.cites.join(',')}}`}::uuid[]) and deleted_at is null and audience->>'kind' = 'company'`,
        )
        expect(live[0]!.n, `${p.slug}#${s.anchor}`).toBe(s.cites.length)
      }
    }
  }

  it('finds a seeded contradiction across linked pages and rewrites only that section (cause lint, log line)', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item('acme', { text: 'Acme pays 30 EUR per seat.', occurredAt: new Date('2026-11-01T10:00:00Z') }) },
          { op: 'upsert', item: item('pricing', { text: 'From December Acme pays 40 EUR per seat.', occurredAt: new Date('2026-12-01T10:00:00Z') }) },
        ],
        tx,
      )
      const acme = await idOf(tx, 'acme')
      const pricing = await idOf(tx, 'pricing')
      await page(tx, 'stakeholder/acme', 'Acme', [
        { anchor: 'price', heading: 'Price', text: 'Acme pays 30 EUR per seat.', cites: [acme] },
        { anchor: 'about', heading: 'About', text: 'A customer.', cites: [acme] },
      ])
      await page(tx, 'outcome/pricing', 'Pricing', [{ anchor: 'decision', heading: 'Decision', text: 'New price for [[stakeholder/acme]]: 40 EUR.', cites: [pricing] }])
      await page(tx, 'company', 'Company', [{ anchor: 'customers', heading: 'Customers', text: 'See [[stakeholder/acme]] and [[outcome/pricing]].', cites: [acme] }])
      const f = lintFakes({ contradicts: vi.fn(async (_it, claims) => claims.map((c) => (c.slug === 'stakeholder/acme' && c.anchor === 'price' ? 'supersedes' : 'consistent'))) })
      const r = await lintWiki(lintDeps(tx, f))
      expect(r.contradictions).toEqual(['stakeholder/acme#price'])
      const [after] = await wikiRead(tx, ['stakeholder/acme'])
      const sections = parsePage(after!.body).sections
      expect(sections.find((s) => s.anchor === 'price')!.text).toContain('40 EUR')
      expect(sections.find((s) => s.anchor === 'price')!.cites).toEqual(expect.arrayContaining([acme, pricing]))
      expect(sections.find((s) => s.anchor === 'about')!.text).toBe('A customer.')
      expect((await wikiHistory(tx, 'stakeholder/acme'))![0]!.cause).toBe('lint')
      expect(f.write).toHaveBeenCalledTimes(1)
      const lines = (await wikiLog(tx, 20)).map((l) => l.line)
      expect(lines.some((l) => l.endsWith('lint | stale stakeholder/acme#price'))).toBe(true)
      expect(lines.some((l) => l.endsWith('lint | night 2026-12-03'))).toBe(true)
    })
  })

  it('records an orphan; a slug linked from two pages with no page gets one (Jev: deserves); a renamed person slug is repointed', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item('a') }, { op: 'upsert', item: item('b') }, { op: 'upsert', item: item('lonely') }], tx)
      const [a, b, lonely] = [await idOf(tx, 'a'), await idOf(tx, 'b'), await idOf(tx, 'lonely')]
      await syncPeoplePages(tx, [{ userId: anna, name: 'Anna Berg', kind: 'human', title: null, accountabilities: [], reportsToUserIds: [] }])
      await page(tx, 'company', 'Company', [{ anchor: 'x', heading: 'X', text: 'We work with [[project/relaunch]].', cites: [a] }])
      await page(tx, 'project/relaunch', 'Relaunch', [{ anchor: 'p', heading: 'Partner', text: 'With [[stakeholder/northwind]], led by [[person/anna-berg]].', cites: [a] }])
      await page(tx, 'outcome/deal', 'Deal', [{ anchor: 'd', heading: 'Deal', text: 'Signed with [[stakeholder/northwind]].', cites: [b] }])
      await page(tx, 'topic/lonely', 'Lonely', [{ anchor: 'l', heading: 'L', text: 'Nobody links here.', cites: [lonely] }])
      // Anna renames herself: her page moves; the old slug becomes an alias.
      await syncPeoplePages(tx, [{ userId: anna, name: 'Anna Lind', kind: 'human', title: null, accountabilities: [], reportsToUserIds: [] }])
      expect((await wikiRead(tx, ['person/anna-berg']))[0]!.slug).toBe('person/anna-lind')
      const f = lintFakes({ deservesPage: vi.fn(async (inputs) => inputs.map((i) => i.slug === 'stakeholder/northwind')) })
      const r = await lintWiki(lintDeps(tx, f))
      expect(r.orphans).toEqual(expect.arrayContaining(['topic/lonely', 'outcome/deal']))
      expect(r.orphans).not.toContain('company')
      expect(r.newPages).toEqual(['stakeholder/northwind'])
      expect(r.repairedLinks).toEqual(['project/relaunch → person/anna-lind'])
      const [relaunch] = await wikiRead(tx, ['project/relaunch'])
      expect(relaunch!.body).toContain('[[person/anna-lind]]')
      expect(relaunch!.body).toContain('[[stakeholder/northwind]]')
      const [nw] = await wikiRead(tx, ['stakeholder/northwind'])
      expect(parsePage(nw!.body).sections[0]!.cites.sort()).toEqual([a, b].sort())
      expect((await wikiLog(tx, 30)).some((l) => l.subject === 'orphan topic/lonely')).toBe(true)
      await assertEverySectionCitesALiveItem(tx)
    })
  })

  it('a broken link nobody else names is rewritten away, never left dangling', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item('a') }], tx)
      const a = await idOf(tx, 'a')
      await page(tx, 'company', 'Company', [{ anchor: 'x', heading: 'X', text: 'We work with [[stakeholder/ghost]].', cites: [a] }])
      const f = lintFakes()
      const r = await lintWiki(lintDeps(tx, f))
      expect(r.brokenLinks).toEqual(['stakeholder/ghost'])
      expect(f.jev.deservesPage).not.toHaveBeenCalled()
      expect((await wikiRead(tx, ['company']))[0]!.body).not.toContain('[[stakeholder/ghost]]')
    })
  })

  it('a deleted source leaves no trace on any page after lint, even when the compiler never forgot it', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item('acme', { text: 'Acme Corp buys 40 seats.' }) },
          { op: 'upsert', item: item('relaunch', { text: 'Relaunch the website by March.' }) },
        ],
        tx,
      )
      const [acme, relaunch] = [await idOf(tx, 'acme'), await idOf(tx, 'relaunch')]
      await page(tx, 'stakeholder/acme', 'Acme', [{ anchor: 'a', heading: 'About', text: 'Acme Corp buys 40 seats.', cites: [acme] }])
      await page(tx, 'company', 'Company', [
        { anchor: 'customers', heading: 'Customers', text: 'Acme Corp buys 40 seats; see [[stakeholder/acme]].', cites: [acme] },
        { anchor: 'work', heading: 'Work', text: 'Relaunch by March, for Acme Corp.', cites: [relaunch, acme] },
      ])
      await reportToBrain({ op: 'delete', key: { sourceModule: 'memory', sourceKind: 'document', sourceId: `acme_${tag}` }, version: 11 }, tx)
      const r = await lintWiki(lintDeps(tx, lintFakes()))
      expect(r.removed).toEqual(['stakeholder/acme'])
      expect(r.uncitedSections).toEqual(expect.arrayContaining(['stakeholder/acme#a', 'company#customers', 'company#work']))
      for (const p of await livePages(tx)) {
        expect(p.body).not.toContain('Acme Corp')
        expect(p.body).not.toContain(acme)
        expect(p.body).not.toContain('[[stakeholder/acme]]')
      }
      await assertEverySectionCitesALiveItem(tx)
    })
  })

  it('a gap asks the page owner exactly one question (never showing the wiki); the same night or the next, not again', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item('relaunch', { text: 'Relaunch the website.' }) }], tx)
      await page(tx, 'project/relaunch', 'Website relaunch', [{ anchor: 'goal', heading: 'Goal', text: 'Relaunch the website.', cites: [await idOf(tx, 'relaunch')] }])
      const f = lintFakes({ gap: vi.fn(async (inputs) => inputs.map(() => 'owner' as const)) })
      expect((await lintWiki(lintDeps(tx, f))).questions).toEqual(['project/relaunch: owner'])
      expect(f.ask).toHaveBeenCalledTimes(1)
      expect(f.ask).toHaveBeenCalledWith({ toUserId: anna, text: 'Who owns “Website relaunch” now?', tags: ['company-knowledge'] })
      expect((await lintWiki(lintDeps(tx, f))).questions).toEqual([])
      expect((await lintWiki(lintDeps(tx, f, '2026-12-04'))).questions).toEqual([])
      expect(f.ask).toHaveBeenCalledTimes(1)
    })
  })

  it('does not ask every night: one question per page and title, at most three a week, none while one is unanswered', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item('src') }], tx)
      const src = await idOf(tx, 'src')
      const section = [{ anchor: 'goal', heading: 'Goal', text: 'Something.', cites: [src] }]
      await page(tx, 'project/deck', 'Pitch deck', section)
      await page(tx, 'outcome/deck', 'Pitch deck', section)
      for (const n of [1, 2, 3, 4]) await page(tx, `project/p${n}`, `Project ${n}`, section)
      let now = new Date('2026-12-03T02:00:00Z')
      let gap: 'owner' | 'status' = 'status'
      const f = lintFakes({ gap: vi.fn(async (inputs) => inputs.map(() => gap)) })
      // Asking stores the question, as questions.ask does.
      f.ask.mockImplementation(async (q) => {
        await tx.insert(teamQuestions).values({
          id: crypto.randomUUID(), authorId: owner, text: q.text, tags: q.tags, audienceKind: 'chosen', audienceGroupIds: [], audienceUserIds: [q.toUserId], createdVia: 'person', createdAt: now,
        })
      })
      const night = async (day: string) => {
        now = new Date(`${day}T02:00:00Z`)
        f.ask.mockClear()
        await lintWiki({ ...lintDeps(tx, f, day), now: () => now })
        return f.ask.mock.calls.map(([q]) => q.text)
      }
      const first = await night('2026-12-03')
      expect(first).toHaveLength(3)
      expect(first.filter((t) => t.includes('Pitch deck')).length).toBeLessThanOrEqual(1)
      // Nothing answered: nothing new, not the next night and not weeks later; another gap changes nothing.
      gap = 'owner'
      expect(await night('2026-12-04')).toEqual([])
      expect(await night('2026-12-20')).toEqual([])
      const asked = await tx.select().from(teamQuestions).where(dsql`author_id = ${owner}`)
      await tx.insert(teamQuestionAnswers).values({ id: crypto.randomUUID(), questionId: asked[0]!.id, authorId: anna, body: 'Anna.', createdVia: 'person' })
      await tx.execute(dsql`insert into "user" (id, name, email) values (${anna}, 'Anna', ${`${anna}@example.test`})`)
      await tx.insert(schema.dashboardDone).values({ userId: anna, itemKey: `question:${asked[1]!.id}` })
      expect(await night('2026-12-20')).toEqual([])
      await tx.execute(dsql`update team_questions set status = 'closed', closed_at = now() where id = ${asked[2]!.id}`)
      // All three settled (answered, ticked off, closed), but within the week: still quiet.
      expect(await night('2026-12-05')).toEqual([])
      const later = await night('2026-12-21')
      expect(later).toHaveLength(2)
      const titles = [...first, ...later].map((t) => /“(.+)”/.exec(t)![1])
      expect(new Set(titles).size).toBe(5)
    })
  })

  it('the spend cap stops the night’s rewrites; the rest waits', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item('a') }], tx)
      const a = await idOf(tx, 'a')
      await page(tx, 'company', 'Company', [{ anchor: 'x', heading: 'X', text: 'See [[topic/ghost-one]].', cites: [a] }])
      await page(tx, 'topic/two', 'Two', [{ anchor: 'y', heading: 'Y', text: 'See [[topic/ghost-two]] and [[company]].', cites: [a] }])
      const f = lintFakes()
      const r = await lintWiki({ ...lintDeps(tx, f), spendCapUsd: 0.005 })
      expect(f.write).toHaveBeenCalledTimes(1)
      expect(r.capped).toBe(true)
    })
  })

  // ── corrections ──

  function compileFakes() {
    const jev: WikiJev = {
      touches: vi.fn(async (it: BrainQueueItem, pages) => pages.map((p) => p.slug === (it.entityHints?.wikiSlug ?? 'stakeholder/acme'))),
      newPage: vi.fn(async (it: BrainQueueItem) => (it.sourceKind === 'correction' ? 'none' : 'stakeholder')),
      sourcePage: vi.fn(async () => false),
      contradicts: vi.fn(async (it: BrainQueueItem, claims) => claims.map(() => (it.sourceKind === 'correction' ? 'supersedes' : 'consistent'))),
    }
    const write = vi.fn(async (req: WikiWriteRequest) => {
      const it = req.item!
      if (req.page.slug === null) return { costUsd: null, output: { title: 'Acme', index_line: 'Acme, a customer.', sections: [{ anchor: 'price', heading: 'Price', text: it.text, cites: [it.id] }] } }
      const s = (req.page as Extract<WikiWriteRequest['page'], { sections: unknown }>).sections.find((x) => x.anchor === 'price')!
      const superseded = req.contradictions.some((c) => c.anchor === 'price' && c.verdict === 'supersedes')
      return { costUsd: null, output: { index_line: 'Acme, a customer.', sections: [{ anchor: 'price', heading: 'Price', text: superseded ? `${it.text.split('\n')[0]} (*superseded*: ${s.text})` : s.text, cites: [...s.cites, it.id] }] } }
    })
    return { jev, write }
  }

  async function compileQueued(tx: AppDatabase, f: ReturnType<typeof compileFakes>) {
    const deps: WikiCompileDeps = { db: tx, resolver: hintEntityResolver, jev: f.jev, write: f.write }
    const mine = (q: BrainQueueItem) => q.sourceId.endsWith(tag) || q.ownerUserId === anna
    for (const q of (await nextItemsFor('wiki', 500, tx)).filter(mine)) {
      await compileItem(q, deps)
      expect(await markProcessed('wiki', q.id, q.version, { ok: true }, tx)).toBe(true)
    }
  }

  it('a correction is a source: it supersedes the claim, is logged with the person, and survives a full rebuild', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item('acme', { text: 'Acme pays 30 EUR per seat.' }) }], tx)
      const f = compileFakes()
      await compileQueued(tx, f)
      expect((await wikiRead(tx, ['stakeholder/acme']))[0]!.body).toContain('30 EUR')
      const out = await correctWiki(tx, { slug: 'stakeholder/acme', statement: 'Acme pays 40 EUR per seat.', userId: anna })
      expect(out.slug).toBe('stakeholder/acme')
      const [queued] = (await nextItemsFor('wiki', 500, tx)).filter((q) => q.sourceKind === 'correction' && q.ownerUserId === anna)
      expect(queued).toMatchObject({ sourceModule: 'brain', audience: { kind: 'company' }, entityHints: { wikiSlug: 'stakeholder/acme' } })
      await compileQueued(tx, f)
      const corrected = (await wikiRead(tx, ['stakeholder/acme']))[0]!.body
      expect(corrected).toContain('40 EUR')
      expect((await wikiLog(tx, 20)).some((l) => l.line.endsWith(`correction | ${anna}`))).toBe(true)
      await rebuildWiki(tx, owner, crypto.randomUUID())
      expect(await wikiRead(tx, ['stakeholder/acme'])).toEqual([])
      await compileQueued(tx, f)
      expect((await wikiRead(tx, ['stakeholder/acme']))[0]!.body).toContain('Acme pays 40 EUR per seat. (*superseded*')
    })
  })

  it('a correction of a page that does not exist is refused', async () => {
    await inRolledBackTx(async (tx) => {
      await expect(correctWiki(tx, { slug: 'stakeholder/nope', statement: 'x', userId: anna })).rejects.toThrow(/No wiki page/)
    })
  })

  // ── revert ──

  it('revert restores an earlier revision as a new one (cause revert); one citing a withdrawn source is refused', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item('a', { text: 'v1' }) }, { op: 'upsert', item: item('b', { text: 'v2' }) }], tx)
      const [a, b] = [await idOf(tx, 'a'), await idOf(tx, 'b')]
      await page(tx, 'topic/t', 'T', [{ anchor: 'x', heading: 'X', text: 'first', cites: [a] }])
      await page(tx, 'topic/t', 'T', [{ anchor: 'x', heading: 'X', text: 'second', cites: [b] }])
      const restored = await revertPage(tx, 'topic/t', 1, owner, crypto.randomUUID())
      expect(restored.version).toBe(3)
      expect((await wikiRead(tx, ['topic/t']))[0]!.body).toContain('first')
      const hist = (await wikiHistory(tx, 'topic/t'))!
      expect(hist[0]).toMatchObject({ version: 3, cause: 'revert' })
      expect((await wikiLog(tx, 5)).some((l) => l.op === 'revert' && l.subject === 'topic/t')).toBe(true)
      await reportToBrain({ op: 'delete', key: { sourceModule: 'memory', sourceKind: 'document', sourceId: `b_${tag}` }, version: 11 }, tx)
      await expect(revertPage(tx, 'topic/t', 2, owner, crypto.randomUUID())).rejects.toThrow(/withdrawn/)
      await expect(revertPage(tx, 'topic/t', 9, owner, crypto.randomUUID())).rejects.toThrow(/no version 9/)
    })
  })
})
