import { eq, sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { markProcessed, nextItemsFor, reportToBrain } from '$lib/server/brain/intake/port'
import { sealPlainBrainItems } from '$lib/server/brain/intake/store'
import type { BrainItem, BrainQueueItem } from '$lib/server/brain/intake/types'
import { brainWikiCitation, brainWikiPage, brainWikiRevision } from '$lib/server/db/company-wiki.schema'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { appDbRole } from '$lib/server/db/tenant-session'
import { compileItem, syncPeoplePages, type WikiCompileDeps, type WikiClef, type WikiWriteRequest } from './compile'
import { parsePage, renderPage } from './markdown'
import { buildPeoplePages, type WikiOrgPerson } from './people'
import { wikiHistory, wikiIndex, wikiLog, wikiRead } from './read'
import { hintEntityResolver } from './resolver'
import { liveAliases, livePages, rebuildWiki, sealPlainWiki, writePage } from './store'
import { MERGE_DUPLICATES_MARK, mergeDuplicatesOnce } from './tick'

/**
 * The wiki compiler on the test database (plan/phase-brain-wiki.md W3), with Clef and the model
 * write faked at the compiler's seam (deterministic per fixture item). Every case runs in a
 * transaction that is rolled back. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe.skipIf(!url)('company wiki compiler (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const anna = `wk_anna_${tag}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
    // What the intake tick does first: rows other runs left plain (before sealing at rest) are sealed.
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
        // Pages are company-wide: start from an empty wiki inside the rolled-back transaction.
        await tx.execute(dsql`delete from brain_wiki_citation`)
        await tx.execute(dsql`delete from brain_wiki_revision`)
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

  const fixture: BrainItem[] = [
    item('relaunch', { sourceKind: 'project', title: 'Website relaunch', text: 'Relaunch the website for Acme by March. Owner: Anna.', entityHints: { projectId: `p1_${tag}` } }),
    item('acme', { title: 'Acme partnership', text: 'Acme Corp is our first enterprise customer; they buy 40 seats.' }),
    item('pricing', { title: 'Pricing decision', text: 'We decided to charge 30 EUR per seat from January.' }),
  ]
  /** What Clef answers per fixture item (by title): the kind of new page, and whether it gets a source page. */
  const plan: Record<string, { newPage: 'project' | 'stakeholder' | 'outcome' | 'none'; source: boolean }> = {
    'Website relaunch': { newPage: 'project', source: false },
    'Acme partnership': { newPage: 'stakeholder', source: true },
    'Pricing decision': { newPage: 'outcome', source: false },
  }

  function fakes() {
    const clef: WikiClef = {
      // The overview always; a page already citing or bound to the item's project.
      touches: vi.fn(async (it: BrainQueueItem, pages) => pages.map((p) => p.slug === 'company' || (it.title === 'Website relaunch' && p.kind === 'project'))),
      newPage: vi.fn(async (it: BrainQueueItem) => plan[it.title]?.newPage ?? 'none'),
      sourcePage: vi.fn(async (it: BrainQueueItem) => plan[it.title]?.source ?? false),
      contradicts: vi.fn(async (_it, claims) => claims.map(() => 'consistent' as const)),
    }
    const write = vi.fn(async (req: WikiWriteRequest) => {
      if (req.mode === 'forget') {
        return {
          costUsd: 0.001,
          output: {
            index_line: `${req.page.slug} (rewritten)`,
            sections: req.rewrite.map((anchor) => {
              const s = 'sections' in req.page ? req.page.sections.find((x) => x.anchor === anchor)! : null
              return { anchor, heading: s!.heading, text: req.sources.map((x) => x.text).join(' '), cites: s!.cites }
            }),
            remove: [],
          },
        }
      }
      const it = req.item!
      const anchor = `from-${it.title.toLowerCase().replace(/[^a-z]+/g, '-')}`
      const link = it.title === 'Acme partnership' && req.slugs.includes('project/website-relaunch') ? ' See [[project/website-relaunch]].' : ''
      if (req.page.slug === null) {
        return { costUsd: 0.002, output: { title: it.title, index_line: `${it.title}.`, sections: [{ anchor: 'overview', heading: 'Overview', text: `${it.text}${link}`, cites: [it.id] }] } }
      }
      return { costUsd: 0.002, output: { index_line: `${req.page.slug} now covers ${it.title}.`, sections: [{ anchor, heading: it.title, text: it.text, cites: [it.id] }] } }
    })
    return { clef, write }
  }

  const deps = (tx: AppDatabase, f: ReturnType<typeof fakes>): WikiCompileDeps => ({ db: tx, resolver: hintEntityResolver, clef: f.clef, write: f.write })

  async function queued(tx: AppDatabase): Promise<BrainQueueItem[]> {
    return (await nextItemsFor('wiki', 500, tx)).filter((q) => q.sourceId.endsWith(tag))
  }

  async function compileAll(tx: AppDatabase, f: ReturnType<typeof fakes>) {
    const order = (q: BrainQueueItem) => {
      const n = fixture.findIndex((i) => i.sourceId === q.sourceId)
      return n === -1 ? fixture.length : n
    }
    for (const q of (await queued(tx)).sort((a, b) => order(a) - order(b))) {
      await compileItem(q, deps(tx, f))
      expect(await markProcessed('wiki', q.id, q.version, { ok: true }, tx)).toBe(true)
    }
  }

  /** Every live page's every section cites at least one live company item, and nothing else. */
  async function assertEverySectionCitesALiveItem(tx: AppDatabase) {
    const pages = (await livePages(tx)).filter((p) => p.kind !== 'person' && p.kind !== 'role')
    for (const p of pages) {
      const { sections } = parsePage(p.body)
      expect(sections.length, p.slug).toBeGreaterThan(0)
      for (const s of sections) {
        expect(s.cites.length, `${p.slug}#${s.anchor}`).toBeGreaterThan(0)
        const live = await tx.execute<{ n: number }>(
          dsql`select count(*)::int as n from brain_item where id = any(${`{${s.cites.join(',')}}`}::uuid[]) and deleted_at is null and audience->>'kind' = 'company'`,
        )
        expect(live[0]!.n, `${p.slug}#${s.anchor}`).toBe(s.cites.length)
      }
    }
  }

  it('the fixture compiles into pages: the index covers each project and stakeholder; every section cites a live item', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(fixture.map((i) => ({ op: 'upsert' as const, item: i })), tx)
      const f = fakes()
      await compileAll(tx, f)
      const index = await wikiIndex(tx)
      const slugs = index.groups.flatMap((g) => g.entries.map((e) => e.slug))
      expect(slugs).toEqual(expect.arrayContaining(['company', 'project/website-relaunch', 'stakeholder/acme-partnership', 'outcome/pricing-decision', 'source/acme-partnership']))
      expect(index.markdown).toContain('## project\n- [[project/website-relaunch]] · Website relaunch')
      // The project page binds to the item's project entity, so the next item about it finds it.
      const [project] = await wikiRead(tx, ['project/website-relaunch'])
      expect(project!.entityKey).toBe(`project:p1_${tag}`)
      // A link to a page made earlier resolves; one LLM write per page.
      const [acme] = await wikiRead(tx, ['stakeholder/acme-partnership'])
      expect(acme!.body).toContain('[[project/website-relaunch]]')
      expect(f.write).toHaveBeenCalledTimes(3 + 1 + 3) // three new pages, one source page, the overview once per item
      await assertEverySectionCitesALiveItem(tx)
      const company = await wikiHistory(tx, 'company')
      expect(company!.map((r) => r.cause)).toEqual(['ingest', 'ingest', 'ingest'])
      expect(company![0]!.costUsd).toBe(0.002)
      const log = await wikiLog(tx, 10)
      expect(log.map((l) => l.line)).toContain('[' + new Date().toISOString().slice(0, 10) + '] ingest | Acme partnership')
    })
  })

  it('an item whose audience is not the whole company never touches a page: a no-op, no Clef, no model', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item('dm', { title: 'Salary talk', text: 'private', audience: { kind: 'members', userIds: [anna, 'someone'] } }) },
          { op: 'upsert', item: item('own', { title: 'My diary', text: 'private', audience: { kind: 'owner' } }) },
        ],
        tx,
      )
      const f = fakes()
      for (const q of await queued(tx)) expect(await compileItem(q, deps(tx, f))).toEqual({ pages: [], removed: [], costUsd: 0, skipped: 'not-company' })
      expect(f.clef.touches).not.toHaveBeenCalled()
      expect(f.write).not.toHaveBeenCalled()
      expect((await wikiIndex(tx)).pages).toBe(0)
    })
  })

  it('a deleted item (or one narrowed away from the company) leaves no trace: its sections are rewritten or removed, its own pages go', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(fixture.map((i) => ({ op: 'upsert' as const, item: i })), tx)
      const f = fakes()
      await compileAll(tx, f)
      const acmeId = (await tx.execute<{ id: string }>(dsql`select id from brain_item where source_id = ${`acme_${tag}`}`))[0]!.id
      // Deleted…
      await reportToBrain({ op: 'delete', key: { sourceModule: 'memory', sourceKind: 'document', sourceId: `acme_${tag}` }, version: 11 }, tx)
      // …and narrowed: the pricing decision is now shared with two people only.
      await reportToBrain({ op: 'upsert', item: { ...fixture[2]!, version: 11, audience: { kind: 'members', userIds: [anna, 'ben'] } } }, tx)
      f.write.mockClear()
      await compileAll(tx, f)
      const slugs = (await wikiIndex(tx)).groups.flatMap((g) => g.entries.map((e) => e.slug))
      expect(slugs).not.toContain('stakeholder/acme-partnership')
      expect(slugs).not.toContain('source/acme-partnership')
      expect(slugs).not.toContain('outcome/pricing-decision')
      expect(slugs).toEqual(expect.arrayContaining(['company', 'project/website-relaunch']))
      const cites = await tx.select().from(brainWikiCitation).where(eq(brainWikiCitation.brainItemId, acmeId))
      expect(cites).toEqual([])
      const [company] = await wikiRead(tx, ['company'])
      expect(company!.body).not.toContain('Acme Corp')
      expect(company!.body).not.toContain('30 EUR')
      await assertEverySectionCitesALiveItem(tx)
      const removed = (await wikiHistory(tx, 'stakeholder/acme-partnership'))!
      expect(removed[0]).toMatchObject({ deleted: true, body: '' })
      expect((await wikiLog(tx, 20)).some((l) => l.op === 'forget' && l.subject === `memory/document/acme_${tag}`)).toBe(true)
    })
  })

  it('a section citing a deleted item and another live one is rewritten from the live one only', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: fixture[0]! }], tx)
      const f = fakes()
      await compileAll(tx, f)
      await reportToBrain([{ op: 'upsert', item: item('update', { title: 'Relaunch update', text: 'Launch moved to April.', entityHints: { projectId: `p1_${tag}` } }) }], tx)
      // The update joins the overview's relaunch section instead of adding its own.
      f.write.mockImplementation(async (req: WikiWriteRequest) => {
        const page = req.page as Extract<WikiWriteRequest['page'], { sections: unknown }>
        const s = page.sections[0]!
        return { costUsd: null, output: { index_line: 'merged', sections: [{ ...s, text: `${s.text} ${req.item!.text}`, cites: [...s.cites, req.item!.id] }] } }
      })
      f.clef.touches = vi.fn(async (_it, pages) => pages.map((p) => p.slug === 'company'))
      await compileAll(tx, f)
      const [before] = await wikiRead(tx, ['company'])
      expect(parsePage(before!.body).sections[0]!.cites).toHaveLength(2)
      f.write.mockReset()
      f.write.mockImplementation(async (req: WikiWriteRequest) => {
        expect(req.mode).toBe('forget')
        expect(req.sources.map((s) => s.title)).toEqual(['Website relaunch'])
        expect(req.cites).not.toContain(req.item?.id)
        const page = req.page as Extract<WikiWriteRequest['page'], { sections: unknown }>
        return { costUsd: null, output: { index_line: 'relaunch only', sections: page.sections.map((s) => ({ ...s, text: req.sources[0]!.text })) } }
      })
      await reportToBrain({ op: 'delete', key: { sourceModule: 'memory', sourceKind: 'document', sourceId: `update_${tag}` }, version: 11 }, tx)
      await compileAll(tx, f)
      const [after] = await wikiRead(tx, ['company'])
      expect(after!.body).not.toContain('April')
      expect(after!.indexLine).toBe('relaunch only')
      await assertEverySectionCitesALiveItem(tx)
    })
  })

  it('a model write that links a page that does not exist, or cites an item it was not given, stores nothing', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: fixture[1]! }], tx)
      const f = fakes()
      f.write.mockImplementation(async (req: WikiWriteRequest) => ({
        costUsd: null,
        output: { title: 'Acme', index_line: 'x', sections: [{ anchor: 'a', heading: 'A', text: 'See [[stakeholder/ghost]].', cites: [req.item!.id] }] },
      }))
      const [q] = await queued(tx)
      await expect(compileItem(q!, deps(tx, f))).rejects.toThrow(/ghost/)
      expect((await wikiIndex(tx)).pages).toBe(0)
    })
  })

  it('person and role pages are built by code from the org chart only: no model, no item citations, rebuilt only when the profile changes', async () => {
    await inRolledBackTx(async (tx) => {
      const people: WikiOrgPerson[] = [
        { userId: anna, name: 'Anna Berg', kind: 'human', title: 'CEO', accountabilities: ['Strategy'], reportsToUserIds: [] },
        { userId: `wk_martin_${tag}`, name: 'Martin Kühn', kind: 'human', title: 'Design Lead', accountabilities: [], reportsToUserIds: [anna] },
      ]
      expect(await syncPeoplePages(tx, people)).toEqual({ written: ['person/anna-berg', 'person/martin-kuhn', 'role/ceo', 'role/design-lead'], removed: [] })
      const pages = await wikiRead(tx, ['person/anna-berg', 'person/martin-kuhn', 'role/ceo'])
      const built = buildPeoplePages(people)
      for (const p of pages) expect(p.body).toBe(built.find((b) => b.slug === p.slug)!.body)
      const cites = await tx.execute<{ n: number }>(dsql`select count(*)::int as n from brain_wiki_citation c join brain_wiki_page p on p.id = c.page_id where p.kind in ('person','role')`)
      expect(cites[0]!.n).toBe(0)
      expect((await wikiHistory(tx, 'person/anna-berg'))!.map((r) => r.cause)).toEqual(['profile'])
      // Same profile: nothing written. Changed title: a new revision; the old role nobody holds goes.
      expect(await syncPeoplePages(tx, people)).toEqual({ written: [], removed: [] })
      const promoted = people.map((p) => (p.userId === anna ? { ...p, title: 'Founder' } : p))
      const r = await syncPeoplePages(tx, promoted)
      expect(r.written).toEqual(['person/anna-berg', 'role/founder'])
      expect(r.removed).toEqual(['role/ceo'])
      expect((await wikiHistory(tx, 'person/anna-berg'))!.map((x) => x.version)).toEqual([2, 1])
      const revs = await tx.select().from(brainWikiRevision).where(dsql`${brainWikiRevision.cause} = 'profile' and ${brainWikiRevision.costUsd} is not null`)
      expect(revs).toEqual([])
    })
  })

  it('a new version of the same item updates the page it created (bound to the item), never opens a -2 page', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(fixture.map((i) => ({ op: 'upsert' as const, item: i })), tx)
      const f = fakes()
      await compileAll(tx, f)
      const pricing = (await livePages(tx)).find((p) => p.slug === 'outcome/pricing-decision')!
      expect(pricing.entityKey).toMatch(/^outcome:item:[0-9a-f-]{36}$/)
      await reportToBrain([{ op: 'upsert', item: { ...fixture[2]!, version: 11, text: 'We decided to charge 32 EUR per seat from January.' } }], tx)
      await compileAll(tx, f)
      const outcomes = (await livePages(tx)).filter((p) => p.kind === 'outcome')
      expect(outcomes.map((p) => p.slug)).toEqual(['outcome/pricing-decision'])
      expect(outcomes[0]!.entityKey).toBe(pricing.entityKey)
      expect(outcomes[0]!.version).toBeGreaterThan(pricing.version)
    })
  })

  it('a page of the kind that already cites the item (written before item keys) is updated, not duplicated', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(fixture.map((i) => ({ op: 'upsert' as const, item: i })), tx)
      const f = fakes()
      await compileAll(tx, f)
      await tx.update(brainWikiPage).set({ entityKey: null }).where(eq(brainWikiPage.slug, 'outcome/pricing-decision'))
      await reportToBrain([{ op: 'upsert', item: { ...fixture[2]!, version: 11 } }], tx)
      await compileAll(tx, f)
      expect((await livePages(tx)).filter((p) => p.kind === 'outcome').map((p) => p.slug)).toEqual(['outcome/pricing-decision'])
    })
  })

  it('merging duplicates once: -N pages of one base citing a common item fold into the one with most sources; their slugs alias it', async () => {
    await inRolledBackTx(async (tx) => {
      await tx.execute(dsql`delete from brain_wiki_alias`)
      await tx.execute(dsql`delete from brain_wiki_lint_mark where mark = ${MERGE_DUPLICATES_MARK}`)
      await reportToBrain(fixture.map((i) => ({ op: 'upsert' as const, item: i })), tx)
      const f = fakes()
      await compileAll(tx, f)
      const pages = await livePages(tx)
      const cite = (slug: string) => parsePage(pages.find((p) => p.slug === slug)!.body).sections[0]!.cites[0]!
      const pricingId = cite('outcome/pricing-decision')
      const acmeId = cite('stakeholder/acme-partnership')
      const dup = (slug: string, cites: string[]) =>
        writePage(tx, {
          slug,
          kind: 'outcome',
          title: 'Pricing decision',
          indexLine: 'Pricing decision.',
          body: renderPage('Pricing decision', cites.map((c, n) => ({ anchor: `s${n}`, heading: `S${n}`, text: 'Pricing.', cites: [c] }))),
          entityKey: null,
          cause: 'ingest',
          item: null,
          runId: crypto.randomUUID(),
          costUsd: null,
        })
      await dup('outcome/pricing-decision-2', [pricingId, acmeId]) // most sources: kept
      await dup('outcome/pricing-decision-3', [pricingId])
      await dup('outcome/pricing-decision-4', [acmeId]) // overlaps -2 only: same page by chain
      await dup('outcome/pricing-decision-5', [cite('project/website-relaunch')]) // no common item: stays

      await mergeDuplicatesOnce(tx)
      const live = (await livePages(tx)).filter((p) => p.kind === 'outcome').map((p) => p.slug)
      expect(live).toEqual(['outcome/pricing-decision-2', 'outcome/pricing-decision-5'])
      const aliases = await liveAliases(tx)
      expect(aliases.get('outcome/pricing-decision')).toBe('outcome/pricing-decision-2')
      expect(aliases.get('outcome/pricing-decision-3')).toBe('outcome/pricing-decision-2')
      expect(aliases.get('outcome/pricing-decision-4')).toBe('outcome/pricing-decision-2')
      expect((await wikiHistory(tx, 'outcome/pricing-decision-3'))![0]).toMatchObject({ cause: 'lint', deleted: true })

      // Once: a later duplicate is left to ingest (which no longer makes them).
      await dup('outcome/pricing-decision-6', [pricingId])
      await mergeDuplicatesOnce(tx)
      expect((await livePages(tx)).some((p) => p.slug === 'outcome/pricing-decision-6')).toBe(true)
    })
  })

  it('rebuild removes every compiled page (people pages stay) and queues every item again; compiling again restores the wiki', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(fixture.map((i) => ({ op: 'upsert' as const, item: i })), tx)
      await syncPeoplePages(tx, [{ userId: anna, name: 'Anna Berg', kind: 'human', title: 'CEO', accountabilities: [], reportsToUserIds: [] }])
      const f = fakes()
      await compileAll(tx, f)
      const before = (await wikiIndex(tx)).groups.flatMap((g) => g.entries.map((e) => e.slug)).sort()
      const r = await rebuildWiki(tx, anna, crypto.randomUUID())
      expect(r.removedPages).toBe(before.length - 2)
      expect(r.requeuedItems).toBeGreaterThanOrEqual(fixture.length)
      expect((await wikiIndex(tx)).groups.map((g) => g.kind)).toEqual(['role', 'person'])
      expect((await wikiHistory(tx, 'company'))![0]).toMatchObject({ cause: 'rebuild', deleted: true })
      await compileAll(tx, f)
      expect((await wikiIndex(tx)).groups.flatMap((g) => g.entries.map((e) => e.slug)).sort()).toEqual(before)
    })
  })

  it('sealed at rest: page and revision text is stored sealed and read back plain; old plain rows are sealed; an unsealed value fails loud', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(fixture.map((i) => ({ op: 'upsert' as const, item: i })), tx)
      await compileAll(tx, fakes())
      const raw = await tx.select().from(brainWikiPage).where(eq(brainWikiPage.slug, 'stakeholder/acme-partnership'))
      expect(raw[0]!.body).not.toContain('Acme Corp')
      expect(raw[0]!.title).not.toContain('Acme')
      expect(raw[0]!.indexLine).not.toContain('Acme')
      const revs = await tx.select().from(brainWikiRevision).where(eq(brainWikiRevision.pageId, raw[0]!.id))
      for (const r of revs) expect(r.body).not.toContain('Acme Corp')
      const [acme] = await wikiRead(tx, ['stakeholder/acme-partnership'])
      expect(acme!.body).toContain('Acme Corp')
      expect((await wikiHistory(tx, 'stakeholder/acme-partnership'))![0]!.body).toContain('Acme Corp')
      // Lexical recall still finds pages by their (sealed) index lines.
      const { lexicalCandidates } = await import('./store')
      expect((await lexicalCandidates(tx, 'acme partnership seats', 8)).map((p) => p.slug)).toContain('stakeholder/acme-partnership')
      // A row written plain (before W5): unreadable until sealed, then read back as it was.
      await tx.update(brainWikiPage).set({ title: 'Plain', indexLine: 'plain line', body: '# Plain\n' }).where(eq(brainWikiPage.id, raw[0]!.id))
      await expect(wikiRead(tx, ['stakeholder/acme-partnership'])).rejects.toThrow('is not sealed')
      expect(await sealPlainWiki(tx)).toBe(1)
      expect(await sealPlainWiki(tx)).toBe(0)
      expect((await wikiRead(tx, ['stakeholder/acme-partnership']))[0]!.title).toBe('Plain')
    })
  })

  it('RLS: a signed-in member reads the wiki; nobody writes it outside the admin pool', async () => {
    await inRolledBackTx(async (tx) => {
      await syncPeoplePages(tx, [{ userId: anna, name: 'Anna Berg', kind: 'human', title: 'CEO', accountabilities: [], reportsToUserIds: [] }])
      await tx.execute(`set local role ${appDbRole()}`)
      await tx.execute(dsql`select set_config('app.current_user_id', ${anna}, true)`)
      expect((await wikiIndex(tx)).pages).toBeGreaterThanOrEqual(2)
      await expect(
        tx.transaction(async (inner) => {
          await inner.insert(brainWikiPage).values({ slug: `topic/x-${tag}`, kind: 'topic', title: 'x', indexLine: 'x', body: '# x\n' })
        }),
      ).rejects.toThrow()
    })
  })
})
