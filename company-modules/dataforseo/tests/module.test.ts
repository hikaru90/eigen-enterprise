import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { credentialsFrom, DataForSeoError, dataForSeoClient } from '../src/api.ts'
import { gateway } from '../src/gateway.ts'
import { collectRanks, fetchVolumes, postRanks, runGeo, type JobDeps } from '../src/jobs.ts'
import { buildModule } from '../src/module.ts'
import { DEFAULT_SETTINGS, onDomain, type Settings } from '../src/settings.ts'
import { memoryStore } from '../src/store-memory.ts'
import { isoWeek } from '../src/store.ts'
import { ModuleCallError } from '../vendor/eigen-sdk/module-runtime.ts'
import { testKernel, type TestKernel } from '../vendor/eigen-sdk/test-kernel.ts'
import { clock, ENV, fakeApi, fixture, mapData, taskPostAnswer, tasksReadyAnswer } from './helpers.ts'
import { storeContract } from './store-contract.ts'

const lockTools = JSON.parse(readFileSync(new URL('../vendor/eigen-sdk/core-tools.json', import.meta.url), 'utf8')) as string[]
const ADMIN = { id: 'u-admin', kind: 'human' as const, roles: ['admin'] }

const refusedWith = (code: string) => (err: unknown) => err instanceof ModuleCallError && err.code === code

function jobDeps(opts: { routes: Parameters<typeof fakeApi>[0]; settings?: Partial<Settings>; at?: string }) {
  const api = fakeApi(opts.routes)
  const c = clock(opts.at ?? '2026-12-09T08:00:00Z')
  const store = memoryStore(c.now)
  let settings: Settings = { ...DEFAULT_SETTINGS, monthlyLimitUsd: 10, targetDomain: 'expedia.com', ...opts.settings }
  const settingsFn = async () => settings
  const gw = gateway({ client: dataForSeoClient(() => credentialsFrom(ENV), api.fetch), store, settings: settingsFn, now: c.now })
  const deps: JobDeps = { store, gateway: gw, settings: settingsFn, now: c.now }
  return { deps, store, api, clock: c, set: (s: Partial<Settings>) => (settings = { ...settings, ...s }) }
}

// ─── Store ──────────────────────────────────────────────────────────────────

test('the memory store keeps the store contract', async () => {
  await storeContract(async () => memoryStore())
})

// ─── Client ─────────────────────────────────────────────────────────────────

test('requests carry Basic auth from the two secrets and go to api.dataforseo.com', async () => {
  const api = fakeApi({ '/v3/serp/google/organic/tasks_ready': () => fixture('serp_google_organic_tasks_ready') })
  const client = dataForSeoClient(() => credentialsFrom(ENV), api.fetch)
  await client.send('x', { method: 'GET', path: '/v3/serp/google/organic/tasks_ready' })
  const sent = api.sent[0]!
  assert.equal(sent.url, 'https://api.dataforseo.com/v3/serp/google/organic/tasks_ready')
  assert.equal(sent.headers.Authorization, `Basic ${Buffer.from('login@example.com:test-password').toString('base64')}`)
  assert.equal(sent.body, undefined)
})

test('missing secrets are named, never guessed', () => {
  assert.throws(() => credentialsFrom({}), /DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD not set/)
  assert.throws(() => credentialsFrom({ DATAFORSEO_LOGIN: 'a' }), /^Error: DATAFORSEO_PASSWORD not set/)
})

test('any status_code other than 20000 is an explicit error', async () => {
  const api = fakeApi({
    '/v3/a': () => ({ version: '0.1', status_code: 40100, status_message: 'You are not authorized to access this resource.', time: '0 sec.', cost: 0, tasks_count: 0, tasks_error: 0, tasks: null }),
    '/v3/b': () => '<html>bad gateway</html>',
  })
  const client = dataForSeoClient(() => credentialsFrom(ENV), api.fetch)
  await assert.rejects(client.send('a', { method: 'GET', path: '/v3/a' }), (e: unknown) => e instanceof DataForSeoError && e.statusCode === 40100 && /40100 You are not authorized/.test(e.message))
  await assert.rejects(client.send('b', { method: 'GET', path: '/v3/b' }), /not JSON/)
})

// ─── Spending guard + cache ─────────────────────────────────────────────────

test('nothing is sent while no monthly limit is set', async () => {
  const t = jobDeps({ routes: {}, settings: { monthlyLimitUsd: null } })
  await t.store.addKeywords([{ keyword: 'flight ticket new york san francisco', locationCode: 2840, languageCode: 'en' }])
  await assert.rejects(postRanks(t.deps), refusedWith('spending_limit_unset'))
  assert.equal(t.api.sent.length, 0)
})

test('a paid request is refused once month-to-date spend reached the limit; last month does not count', async () => {
  const t = jobDeps({ routes: { '/v3/serp/google/organic/task_post': (b) => taskPostAnswer(b) }, settings: { monthlyLimitUsd: 1 } })
  await t.store.addKeywords([{ keyword: 'flights', locationCode: 2840, languageCode: 'en' }])
  await t.store.record({ hash: null, endpoint: 'old', request: null, response: {}, cost: 5, at: new Date('2026-11-30T23:00:00Z') })
  await t.store.record({ hash: null, endpoint: 'x', request: null, response: {}, cost: 1, at: new Date('2026-12-01T00:00:00Z') })
  await assert.rejects(postRanks(t.deps), (e: unknown) => refusedWith('spending_limit_reached')(e) && /\$1\.0000, at or over the monthly limit of \$1\.00/.test((e as Error).message))
  assert.equal(t.api.sent.length, 0)
  t.set({ monthlyLimitUsd: 2 })
  assert.deepEqual(await postRanks(t.deps), { posted: 1 })
})

test("every answer's cost is recorded, and the same request in the same period is not paid twice", async () => {
  const t = jobDeps({ routes: { '/v3/keywords_data/google_ads/search_volume/live': () => fixture('keywords_data_google_ads_search_volume_live') } })
  await t.store.addKeywords([{ keyword: 'buy laptop', locationCode: 2840, languageCode: 'en' }])
  const call = () =>
    t.deps.gateway.call({
      endpoint: 'kw',
      request: { method: 'POST', path: '/v3/keywords_data/google_ads/search_volume/live', body: [{ keywords: ['buy laptop'] }] },
      paid: true,
      period: '2026-12',
    })
  await call()
  await call()
  assert.equal(t.api.sent.length, 1, 'the second answer came from raw')
  assert.deepEqual(t.store.spendRows.map((r) => [r.endpoint, r.cost]), [['kw', 0.075]])
})

test('a failed task records its cost, throws, and is not cached', async () => {
  const failed = { ...fixture('serp_google_organic_task_post') } as Record<string, unknown> & { tasks: Record<string, unknown>[] }
  failed.tasks = [{ ...failed.tasks[0], status_code: 40501, status_message: 'Invalid Field: location_code.', cost: 0 }]
  const t = jobDeps({ routes: { '/v3/serp/google/organic/task_post': () => failed } })
  await t.store.addKeywords([{ keyword: 'flights', locationCode: 1, languageCode: 'en' }])
  await assert.rejects(postRanks(t.deps), /1 of 1 tasks failed: 40501 Invalid Field: location_code\./)
  await assert.rejects(postRanks(t.deps), /40501/)
  assert.equal(t.api.sent.length, 2)
  assert.deepEqual(t.store.spendRows.map((r) => r.cost), [0.0045, 0.0045])
  assert.deepEqual(await t.store.pendingSerpTasks(), [])
})

// ─── Ranks ──────────────────────────────────────────────────────────────────

test('ranks: post once a day to the standard queue, collect what tasks_ready lists, first organic result on the domain', async () => {
  let ready: string[] = []
  const t = jobDeps({
    routes: {
      '/v3/serp/google/organic/task_post': (b) => taskPostAnswer(b),
      '/v3/serp/google/organic/tasks_ready': () => tasksReadyAnswer(ready),
      '/v3/serp/google/organic/task_get/regular/': () => fixture('serp_google_organic_task_get_regular'),
    },
    settings: { rankDepth: 100 },
  })
  const [flight, other] = await t.store.addKeywords([
    { keyword: 'flight ticket new york san francisco', locationCode: 2840, languageCode: 'en' },
    { keyword: 'cheap flights', locationCode: 2840, languageCode: 'en' },
  ])
  assert.deepEqual(await postRanks(t.deps), { posted: 2 })
  assert.deepEqual(t.api.sent[0]!.body, [
    { keyword: 'flight ticket new york san francisco', location_code: 2840, language_code: 'en', depth: 100, device: 'desktop', tag: String(flight!.id) },
    { keyword: 'cheap flights', location_code: 2840, language_code: 'en', depth: 100, device: 'desktop', tag: String(other!.id) },
  ])
  assert.deepEqual(await postRanks(t.deps), { posted: 0 }, 'a second run the same day posts nothing')

  const pending = await t.store.pendingSerpTasks()
  const flightTask = pending.find((p) => p.keywordId === flight!.id)!
  ready = [flightTask.id, '11151406-0696-0066-0000-c4ece317cdb2'] // another task on the account is never fetched
  assert.deepEqual(await collectRanks(t.deps), { collected: 1, waiting: 1 })
  const gets = t.api.sent.filter((s) => s.url.includes('/task_get/'))
  assert.deepEqual(gets.map((s) => s.url), [`https://api.dataforseo.com/v3/serp/google/organic/task_get/regular/${flightTask.id}`])
  assert.deepEqual(
    (await t.store.rankings({})).map((r) => [r.keyword, r.position, r.url, r.depth]),
    [['flight ticket new york san francisco', 2, 'https://www.expedia.com/lp/flights/jfk/sfo/new-york-to-san-francisco', 100]],
  )
})

test('ranks: paid and featured results never count, a domain not in the results ranks null', async () => {
  let ready: string[] = []
  const t = jobDeps({
    routes: {
      '/v3/serp/google/organic/task_post': (b) => taskPostAnswer(b),
      '/v3/serp/google/organic/tasks_ready': () => tasksReadyAnswer(ready),
      '/v3/serp/google/organic/task_get/regular/': () => fixture('serp_google_organic_task_get_regular'),
    },
    settings: { targetDomain: 'kayak.com' },
  })
  await t.store.addKeywords([{ keyword: 'flight ticket new york san francisco', locationCode: 2840, languageCode: 'en' }])
  await postRanks(t.deps)
  ready = (await t.store.pendingSerpTasks()).map((p) => p.id)
  await collectRanks(t.deps)
  assert.deepEqual((await t.store.rankings({})).map((r) => [r.position, r.url]), [[null, null]])
})

test('ranks need a target domain', async () => {
  const t = jobDeps({ routes: {}, settings: { targetDomain: null } })
  await assert.rejects(postRanks(t.deps), refusedWith('target_domain_unset'))
})

test('onDomain compares DNS labels: the domain and its subdomains, nothing else', () => {
  assert.equal(onDomain('www.expedia.com', 'expedia.com'), true)
  assert.equal(onDomain('expedia.com.', 'expedia.com'), true)
  assert.equal(onDomain('notexpedia.com', 'expedia.com'), false)
  assert.equal(onDomain('expedia.com.evil.io', 'expedia.com'), false)
  assert.equal(onDomain(null, 'expedia.com'), false)
})

// ─── Volumes ────────────────────────────────────────────────────────────────

test('volumes: one Google Ads search volume request per location × language, monthly rows saved, once a month', async () => {
  const t = jobDeps({ routes: { '/v3/keywords_data/google_ads/search_volume/live': () => fixture('keywords_data_google_ads_search_volume_live') } })
  const [buy] = await t.store.addKeywords(
    ['buy laptop', 'cheap laptops for sale', 'purchase laptop'].map((keyword) => ({ keyword, locationCode: 2840, languageCode: 'en' })),
  )
  const r = await fetchVolumes(t.deps)
  assert.equal(r.keywords, 3)
  assert.deepEqual(r.unmatched, [])
  assert.deepEqual(t.api.sent[0]!.body, [{ keywords: ['buy laptop', 'cheap laptops for sale', 'purchase laptop'], location_code: 2840, language_code: 'en' }])
  const buyRows = await t.store.volumes({ keywordId: buy!.id })
  assert.deepEqual(buyRows[0], { keywordId: buy!.id, keyword: 'buy laptop', year: 2023, month: 10, searchVolume: 2400 })
  assert.deepEqual(await fetchVolumes(t.deps), { keywords: 0, months: 0, unmatched: [] })
  assert.equal(t.api.sent.length, 1)
})

// ─── GEO ────────────────────────────────────────────────────────────────────

test('GEO, ChatGPT (LLM Scraper): cited from the sources DataForSEO lists, mentioned null when no brand entity has a URL', async () => {
  const t = jobDeps({
    routes: { '/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced': () => fixture('ai_optimization_chat_gpt_llm_scraper_live_advanced') },
    settings: { targetDomain: 'wikipedia.org', geoEngines: ['chat_gpt_scraper'] },
  })
  await t.store.setGeoQuestions([{ question: 'albert einstein', locationCode: 2840, languageCode: 'en' }])
  assert.deepEqual(await runGeo(t.deps), { checked: 1 })
  assert.deepEqual(t.api.sent[0]!.body, [{ keyword: 'albert einstein', location_code: 2840, language_code: 'en' }])
  const [row] = await t.store.geoResults({})
  assert.equal(row!.status, 'answered')
  assert.equal(row!.week, isoWeek(new Date('2026-12-09T08:00:00Z')))
  assert.equal(row!.model, 'gpt-4o')
  assert.equal(row!.cited, true)
  assert.equal(row!.mentioned, null)
  assert.deepEqual(row!.citedUrls, [
    'https://en.wikipedia.org/wiki/Albert_Einstein?utm_source=chatgpt.com',
    ...row!.citedUrls.slice(1),
  ])
  assert.ok(row!.answerExcerpt!.length <= 500)
  assert.deepEqual(await runGeo(t.deps), { checked: 0 }, 'once a week')
})

test('GEO, ChatGPT: mentioned is true when a brand entity DataForSEO lists has a URL on the domain', async () => {
  const answer = fixture('ai_optimization_chat_gpt_llm_scraper_live_advanced') as { tasks: { result: Record<string, unknown>[] }[] }
  answer.tasks[0]!.result[0]!.brand_entities = [{ type: 'chat_gpt_brand_entity', title: 'Acme', category: 'software', markdown: 'Acme', urls: [{ url: 'https://www.acme.io/', domain: 'www.acme.io' }] }]
  const t = jobDeps({
    routes: { '/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced': () => answer },
    settings: { targetDomain: 'acme.io', geoEngines: ['chat_gpt_scraper'] },
  })
  await t.store.setGeoQuestions([{ question: 'albert einstein', locationCode: 2840, languageCode: 'en' }])
  await runGeo(t.deps)
  const [row] = await t.store.geoResults({})
  assert.equal(row!.mentioned, true)
  assert.equal(row!.cited, false)
})

test('GEO, Google AI Overview (LLM Mentions): the item for exactly this question; no item = no_data', async () => {
  const t = jobDeps({
    routes: { '/v3/ai_optimization/llm_mentions/search/live': () => fixture('ai_optimization_llm_mentions_search_live') },
    settings: { targetDomain: 'ebsco.com', geoEngines: ['google_ai_overview'] },
  })
  await t.store.setGeoQuestions([
    { question: 'Bayerische Motoren Werke', locationCode: 2840, languageCode: 'en' },
    { question: 'bmw prices', locationCode: 2840, languageCode: 'en' },
  ])
  await runGeo(t.deps)
  assert.deepEqual(t.api.sent[0]!.body, [
    { target: [{ keyword: 'Bayerische Motoren Werke', search_scope: ['question'] }], location_code: 2840, language_code: 'en', platform: 'google', limit: 10 },
  ])
  const rows = await t.store.geoResults({})
  const bmw = rows.find((r) => r.question === 'Bayerische Motoren Werke')!
  assert.equal(bmw.status, 'answered')
  assert.equal(bmw.model, 'google_ai_overview')
  assert.equal(bmw.cited, true)
  assert.equal(bmw.mentioned, null)
  assert.ok(bmw.citedUrls[0]!.startsWith('https://www.ebsco.com/'))
  const prices = rows.find((r) => r.question === 'bmw prices')!
  assert.deepEqual([prices.status, prices.cited, prices.citedUrls], ['no_data', null, []])
})

test('GEO, LLM Responses: the chosen model, cited from the answer annotations', async () => {
  const t = jobDeps({
    routes: { '/v3/ai_optimization/chat_gpt/llm_responses/live': () => fixture('ai_optimization_chat_gpt_llm_responses_live') },
    settings: { targetDomain: 'ouest-france.fr', geoEngines: ['chat_gpt_responses'], llmResponsesModel: 'gpt-4.1-mini' },
  })
  await t.store.setGeoQuestions([{ question: 'how relevant is the amusement park business in France', locationCode: 2250, languageCode: 'fr' }])
  await runGeo(t.deps)
  assert.deepEqual(t.api.sent[0]!.body, [{ user_prompt: 'how relevant is the amusement park business in France', model_name: 'gpt-4.1-mini', web_search: true }])
  const [row] = await t.store.geoResults({})
  assert.equal(row!.model, 'gpt-4.1-mini-2025-04-14')
  assert.equal(row!.cited, true)
  assert.equal(row!.mentioned, null)
  assert.ok(row!.citedUrls.some((u) => u.startsWith('https://www.latribune.fr/')))
  assert.deepEqual(t.store.spendRows.map((r) => r.cost), [0.029631])
})

// ─── Tools, schedule (through the test kernel) ─────────────────────────────

function moduleUnderTest(routes: Parameters<typeof fakeApi>[0], at = '2026-12-09T08:00:00Z') {
  const api = fakeApi(routes)
  const c = clock(at)
  const store = memoryStore(c.now)
  const logs: string[] = []
  let kernel: TestKernel | null = null
  const built = buildModule({ store, fetch: api.fetch, env: ENV, data: () => mapData(kernel!.data), now: c.now, log: (l) => logs.push(l) })
  kernel = testKernel({ tools: built.tools }, { uses: { tools: [] }, lockTools })
  return { kernel, store, api, clock: c, runner: built.runner, logs }
}

test('tools: settings are validated; the module refuses to run until a limit is set', async () => {
  const m = moduleUnderTest({})
  const got = (await m.kernel.invoke('settings_get', {})) as { settings: Settings; monthToDateUsd: number }
  assert.equal(got.settings.monthlyLimitUsd, null)
  assert.equal(got.monthToDateUsd, 0)
  await assert.rejects(m.kernel.invoke('settings_set', { targetDomain: 'https://acme.io/' }, ADMIN), refusedWith('invalid_input'))
  await assert.rejects(m.kernel.invoke('settings_set', { monthlyLimitUsd: 0 }, ADMIN), refusedWith('invalid_input'))
  await assert.rejects(m.kernel.invoke('settings_set', { geoEngines: ['chat_gpt_responses'] }, ADMIN), /needs llmResponsesModel/)
  const set = (await m.kernel.invoke('settings_set', { monthlyLimitUsd: 25, targetDomain: 'Acme.IO' }, ADMIN)) as { settings: Settings }
  assert.equal(set.settings.targetDomain, 'acme.io')
  assert.equal(set.settings.monthlyLimitUsd, 25)
})

test('tools: track, list, untrack keywords (stored as DataForSEO keeps them)', async () => {
  const m = moduleUnderTest({})
  const tracked = (await m.kernel.invoke('track_keywords', { keywords: [{ keyword: '  Buy   Laptop ', locationCode: 2840, languageCode: 'en' }] })) as { keywords: { id: number; keyword: string }[] }
  assert.equal(tracked.keywords[0]!.keyword, 'buy laptop')
  await assert.rejects(m.kernel.invoke('track_keywords', { keywords: [{ keyword: 'x', locationCode: 2840, languageCode: 'english' }] }), refusedWith('invalid_input'))
  assert.deepEqual(await m.kernel.invoke('untrack_keyword', { id: tracked.keywords[0]!.id }), { untracked: tracked.keywords[0]!.id })
  await assert.rejects(m.kernel.invoke('untrack_keyword', { id: 999 }), refusedWith('not_found'))
  assert.deepEqual(((await m.kernel.invoke('keywords', {})) as { keywords: unknown[] }).keywords, [])
  assert.equal(((await m.kernel.invoke('keywords', { includeUntracked: true })) as { keywords: unknown[] }).keywords.length, 1)
})

test('tools: run_now queues jobs; outcomes (a refusal too) show in settings_get, spend by endpoint in spend', async () => {
  const m = moduleUnderTest({ '/v3/keywords_data/google_ads/search_volume/live': () => fixture('keywords_data_google_ads_search_volume_live') })
  await m.kernel.invoke('track_keywords', { keywords: [{ keyword: 'buy laptop', locationCode: 2840, languageCode: 'en' }] })
  assert.deepEqual(await m.kernel.invoke('run_now', { jobs: ['volumes'] }), { queued: ['volumes'] })
  await m.runner.run([])
  let runs = ((await m.kernel.invoke('settings_get', {})) as { lastRuns: Record<string, { ok: boolean; code: string | null }> }).lastRuns
  assert.deepEqual([runs.volumes!.ok, runs.volumes!.code], [false, 'spending_limit_unset'])
  assert.equal(m.api.sent.length, 0)

  await m.kernel.invoke('settings_set', { monthlyLimitUsd: 5, targetDomain: 'acme.io' }, ADMIN)
  await m.kernel.invoke('run_now', { jobs: ['volumes'] })
  await m.runner.run([])
  runs = ((await m.kernel.invoke('settings_get', {})) as { lastRuns: Record<string, { ok: boolean; code: string | null }> }).lastRuns
  assert.equal(runs.volumes!.ok, true)
  const volumes = (await m.kernel.invoke('volumes', {})) as { volumes: unknown[] }
  assert.ok(volumes.volumes.length > 0)
  assert.deepEqual(await m.kernel.invoke('spend', {}), {
    month: '2026-12',
    totalUsd: 0.075,
    limitUsd: 5,
    byEndpoint: [{ endpoint: 'keywords_data.google_ads.search_volume.live', requests: 1, costUsd: 0.075 }],
  })
  assert.deepEqual(((await m.kernel.invoke('spend', { month: '2026-11' })) as { totalUsd: number }).totalUsd, 0)
  await assert.rejects(m.kernel.invoke('run_now', { jobs: ['everything'] }), refusedWith('invalid_input'))
})

test('schedule: daily ranks, monthly volumes, weekly GEO; a refused job is tried again at the next tick', async () => {
  const m = moduleUnderTest({
    '/v3/serp/google/organic/task_post': (b) => taskPostAnswer(b),
    '/v3/serp/google/organic/tasks_ready': () => tasksReadyAnswer([]),
    '/v3/keywords_data/google_ads/search_volume/live': () => fixture('keywords_data_google_ads_search_volume_live'),
    '/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced': () => fixture('ai_optimization_chat_gpt_llm_scraper_live_advanced'),
    '/v3/ai_optimization/llm_mentions/search/live': () => fixture('ai_optimization_llm_mentions_search_live'),
  }, '2026-12-09T08:00:00Z')
  await m.kernel.invoke('track_keywords', { keywords: [{ keyword: 'buy laptop', locationCode: 2840, languageCode: 'en' }] })
  await m.kernel.invoke('geo_questions_set', { questions: [{ question: 'albert einstein', locationCode: 2840, languageCode: 'en' }] })

  await m.runner.tick()
  assert.equal(m.api.sent.length, 0, 'no limit: nothing is sent')
  assert.equal((m.kernel.data.get('schedule.json') as Record<string, unknown>).ranksDay, undefined)

  await m.kernel.invoke('settings_set', { monthlyLimitUsd: 5, targetDomain: 'wikipedia.org' }, ADMIN)
  await m.runner.tick()
  const paths = () => m.api.sent.map((s) => new URL(s.url).pathname)
  assert.deepEqual(paths(), [
    '/v3/serp/google/organic/task_post',
    '/v3/keywords_data/google_ads/search_volume/live',
    '/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced',
    '/v3/ai_optimization/llm_mentions/search/live',
  ])
  assert.deepEqual(m.kernel.data.get('schedule.json'), { ranksDay: '2026-12-09', volumesMonth: '2026-12', geoWeek: '2026-W50' })

  m.clock.set('2026-12-09T09:00:00Z')
  await m.runner.tick()
  assert.deepEqual(paths().slice(4), ['/v3/serp/google/organic/tasks_ready'], 'same day: only collecting the pending task')

  m.clock.set('2026-12-10T09:00:00Z')
  await m.runner.tick()
  assert.deepEqual(paths().slice(5), ['/v3/serp/google/organic/tasks_ready', '/v3/serp/google/organic/task_post'], 'next day: ranks again, not volumes or GEO')

  const geo = (await m.kernel.invoke('geo_results', {})) as { results: { engine: string }[] }
  assert.deepEqual(geo.results.map((r) => r.engine).sort(), ['chat_gpt_scraper', 'google_ai_overview'])
})

test('the module keeps no secret in its files and reaches only api.dataforseo.com', () => {
  const yaml = readFileSync(new URL('../module.yaml', import.meta.url), 'utf8')
  assert.match(yaml, /secrets: \[DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD\]/)
  assert.match(yaml, /network: \['api\.dataforseo\.com:443'\]/)
})
