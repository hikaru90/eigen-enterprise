import type { Store } from '../src/store.ts'
import { strict as assert } from 'node:assert'

/**
 * What every store does (src/store.ts). Run on the memory store by the module's own tests and on
 * the Postgres store, over migrations/0001_dataforseo.sql, by company-modules/dataforseo.spec.ts.
 * `make` returns an empty store.
 */
export async function storeContract(make: () => Promise<Store>): Promise<void> {
  // spend + raw
  {
    const s = await make()
    assert.equal(await s.rawGet('h1'), null)
    await s.record({ hash: 'h1', endpoint: 'a', request: [{ x: 1 }], response: { cost: 0.5 }, cost: 0.5, at: new Date('2026-12-02T10:00:00Z') })
    await s.record({ hash: null, endpoint: 'b', request: null, response: { cost: 0.25 }, cost: 0.25, at: new Date('2026-12-03T10:00:00Z') })
    await s.record({ hash: null, endpoint: 'a', request: null, response: {}, cost: 1, at: new Date('2026-11-30T10:00:00Z') })
    assert.deepEqual(await s.rawGet('h1'), { response: { cost: 0.5 } })
    assert.equal(await s.spendSince(new Date('2026-12-01T00:00:00Z')), 0.75)
    assert.deepEqual(await s.spendByEndpoint(new Date('2026-12-01T00:00:00Z'), null), [
      { endpoint: 'a', requests: 1, costUsd: 0.5 },
      { endpoint: 'b', requests: 1, costUsd: 0.25 },
    ])
    assert.deepEqual(await s.spendByEndpoint(new Date('2026-11-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z')), [{ endpoint: 'a', requests: 1, costUsd: 1 }])
  }

  // keywords, tasks, ranks, volumes
  {
    const s = await make()
    const [a, b] = await s.addKeywords([
      { keyword: 'buy laptop', locationCode: 2840, languageCode: 'en' },
      { keyword: 'buy laptop', locationCode: 2276, languageCode: 'de' },
    ])
    assert.ok(a && b && a.id !== b.id && a.active)
    const again = await s.addKeywords([{ keyword: 'buy laptop', locationCode: 2840, languageCode: 'en' }])
    assert.equal(again[0]!.id, a.id, 'the same keyword × location × language is one row')
    assert.equal(await s.deactivateKeyword(a.id), true)
    assert.equal(await s.deactivateKeyword(999_999), false)
    assert.deepEqual((await s.keywords(true)).map((k) => k.id), [b.id])
    assert.deepEqual((await s.keywords(false)).map((k) => k.id), [a.id, b.id])
    await s.addKeywords([{ keyword: 'buy laptop', locationCode: 2840, languageCode: 'en' }])
    assert.equal((await s.keywords(true)).length, 2, 'tracking again makes it active')

    const task = { id: '00000000-0000-0000-0000-000000000001', keywordId: a.id, day: '2026-12-09', engine: 'google_organic_desktop', depth: 10 }
    await s.addSerpTasks([task])
    assert.deepEqual([...(await s.postedKeywordIds('2026-12-09', 'google_organic_desktop'))], [a.id])
    assert.deepEqual(await s.pendingSerpTasks(), [task])
    await s.saveRank(task, { position: 3, url: 'https://example.com/a' })
    assert.deepEqual(await s.pendingSerpTasks(), [])
    assert.deepEqual(await s.rankings({}), [
      { day: '2026-12-09', keywordId: a.id, keyword: 'buy laptop', locationCode: 2840, languageCode: 'en', engine: 'google_organic_desktop', position: 3, url: 'https://example.com/a', depth: 10 },
    ])
    assert.deepEqual(await s.rankings({ from: '2026-12-10' }), [])

    const since = new Date(Date.now() - 60_000)
    await s.saveVolumes([
      { keywordId: a.id, year: 2026, month: 10, searchVolume: 100 },
      { keywordId: a.id, year: 2026, month: 11, searchVolume: null },
    ])
    await s.saveVolumes([{ keywordId: a.id, year: 2026, month: 11, searchVolume: 120 }])
    assert.deepEqual(await s.volumes({ keywordId: a.id }), [
      { keywordId: a.id, keyword: 'buy laptop', year: 2026, month: 11, searchVolume: 120 },
      { keywordId: a.id, keyword: 'buy laptop', year: 2026, month: 10, searchVolume: 100 },
    ])
    assert.deepEqual([...(await s.volumeFetchedIds(since))], [a.id])
  }

  // GEO
  {
    const s = await make()
    const [q1, q2] = await s.setGeoQuestions([
      { question: 'best crm for agencies', locationCode: 2840, languageCode: 'en' },
      { question: 'what is eigenenterprise', locationCode: 2840, languageCode: 'en' },
    ])
    assert.ok(q1 && q2)
    const now = await s.setGeoQuestions([{ question: 'what is eigenenterprise', locationCode: 2840, languageCode: 'en' }])
    assert.deepEqual(now.map((q) => q.id), [q2.id])
    assert.deepEqual((await s.geoQuestions(true)).map((q) => q.id), [q2.id])
    assert.equal((await s.geoQuestions(false)).length, 2)
    const check = {
      questionId: q2.id,
      engine: 'chat_gpt_scraper',
      week: '2026-W50',
      status: 'answered' as const,
      model: 'gpt-4o',
      mentioned: null,
      cited: true,
      citedUrls: ['https://example.com/'],
      answerExcerpt: 'An answer',
    }
    await s.saveGeoCheck(check)
    await s.saveGeoCheck({ ...check, cited: false })
    assert.deepEqual([...(await s.geoCheckedIds('2026-W50', 'chat_gpt_scraper'))], [q2.id])
    const results = await s.geoResults({ week: '2026-W50' })
    assert.equal(results.length, 1)
    const { at, ...rest } = results[0]!
    assert.equal(typeof at, 'string')
    assert.deepEqual(rest, { ...check, cited: false, question: 'what is eigenenterprise' })
  }
}
