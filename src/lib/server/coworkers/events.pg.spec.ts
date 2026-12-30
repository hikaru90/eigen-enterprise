import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { coworkersOnPostgres, type CoworkersHarness } from './events-fixtures'

// The decision slot on the mock gateway's decision endpoint, as the harness sets it.
vi.mock('$lib/server/llm/slots', async (orig) => {
  const actual = (await orig()) as typeof import('$lib/server/llm/slots')
  const sw = () => (globalThis as Record<string, { decision: unknown; source: unknown } | undefined>).__eeCoworkerEventsSpec
  return {
    ...actual,
    resolveSlot: async (...a: Parameters<typeof actual.resolveSlot>) => (a[0] === 'decision' && sw()?.decision ? sw()!.decision : actual.resolveSlot(...a)),
    companySlotSource: async (...a: Parameters<typeof actual.companySlotSource>) => sw()?.source ?? actual.companySlotSource(...a),
  }
})

/**
 * C7, routed once, on the test database with the mock gateway's decision endpoint on a real HTTP
 * port (scripts/mock-gateway-decisions.mjs): the subscription, one coworker_event_route per event
 * across two routers (two app processes: two instances of the coworkers bundle, each started), one
 * coworker_event_observation per co-worker linked to it, the decisions in decision_log with
 * the one call's cost row on the message's author, a capped co-worker counted, and an admin's label
 * counted as agreement (decisions.label / decisions.log). The co-workers and Messages modules run
 * from their signed bundles with their module databases (events-fixtures.ts); this run's people,
 * co-workers and channel are its own rows, removed afterwards. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()

// Every test waits on Messages' NOTIFY and the started turns, while other spec processes share the database: a minute each.
describe.skipIf(!url)('co-worker event reactions (Postgres) + Clef on the mock decision endpoint', { timeout: 60_000 }, () => {
  let h: CoworkersHarness

  beforeAll(async () => {
    h = await coworkersOnPostgres()
    await h.start()
  }, 60_000)
  afterAll(async () => {
    await h?.close()
  })
  // Switched off again at once: a co-worker switched on is a member of every public channel, and other
  // spec processes post there.
  afterEach(async () => {
    await h?.reset()
  })

  async function setup() {
    await h.reset()
    const admin = await h.person('admin', 'admin', 'Ari Admin')
    const cw = await h.coworker({ key: 'marketing', name: 'Marketing', title: 'Marketing Manager', accountabilities: ['Launch communication'], lens: 'On brand, on time.', reportsTo: admin.id, dailyCapUsd: 2 })
    const cw2 = await h.coworker({ key: 'gtm', name: 'GTM', title: 'GTM Lead', accountabilities: ['Pricing'], lens: 'On brand, on time.', reportsTo: admin.id, dailyCapUsd: 2 })
    await h.handle().reload()
    // A private channel: only these co-workers are its members (the shared database keeps other runs' co-workers).
    const launch = await h.channel(admin, 'launch', { private: true, members: [cw.id, cw2.id] })
    const view = await h.run<{ id: string; dailyCapUsd: number }>(admin, 'coworkers.get', { user_id: cw.id })
    const gtm = await h.run<{ id: string; dailyCapUsd: number }>(admin, 'coworkers.get', { user_id: cw2.id })
    /** Ari's message in #launch (posted while nobody is switched on, so only the test routes it), as its event. */
    const event = async (body: string) => {
      const id = await h.post(admin, launch, body)
      await h.settle()
      return {
        kind: 'channel_message',
        id,
        conversationId: launch,
        channelName: h.channelName(launch),
        privateChannel: false,
        threadRootId: id,
        isReply: false,
        authorId: admin.id,
        authorName: 'Ari Admin',
        body,
        at: '2026-11-23T09:00:00.000Z',
      }
    }
    return { admin, cw, cw2, view, gtm, event }
  }

  it('switched on, routed once across two processes: one call billed to the author, one decision and observation per co-worker; an admin label counts', async () => {
    const { admin, cw, cw2, view, gtm, event } = await setup()
    const body = 'Draft the launch post.'
    const e = await event(body)
    h.clef.answer = (_id, n) => (n === 0 ? ['yes', 0.81] : ['no', 0.7])
    const other = await h.secondProcess()
    try {
      const a = h.handle().events!.router
      const b = other.handle.events!.router
      const mine = async (r: typeof a) => (await r.listening('channel_message')).map((v) => v.id).filter((id) => id === cw.id || id === cw2.id)
      expect(await mine(a)).toEqual([])
      await h.run(admin, 'coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: ['channel_message'] })
      await h.run(admin, 'coworkers.event_subscriptions_set', { user_id: cw2.id, event_kinds: ['channel_message'] })
      const subscribed = await h.operator`select coworker_user_id from mod_coworkers.coworker_event_subscription where coworker_user_id in ${h.operator([cw.id, cw2.id])} and event_kind = 'channel_message' order by 1`
      expect(subscribed.map((r) => r.coworker_user_id)).toEqual([cw.id, cw2.id].sort())
      expect((await mine(b)).sort()).toEqual([cw.id, cw2.id].sort())

      const first = (await a.route(e, [view, gtm])) as { coworkers: Record<string, { decisionId: string }> }
      expect(first).toMatchObject({ outcome: 'decided', coworkers: { [cw.id]: { outcome: 'queued', runId: expect.any(String) }, [cw2.id]: { outcome: 'observed', runId: null } } })
      expect(await b.route(e, [view, gtm])).toEqual({ outcome: 'duplicate' })
      await h.settle()
      expect((await h.runsHere([cw.id, cw2.id])).map((r) => [r.coworkerUserId, r.status])).toEqual([[cw.id, 'done']])

      const routes = await h.operator`select id, event_id, author_user_id, outcome, candidates, questions from mod_coworkers.coworker_event_route where author_user_id = ${admin.id}`
      expect(routes.map((r) => ({ ...r }))).toEqual([{ id: expect.any(String), event_id: e.id, author_user_id: admin.id, outcome: 'decided', candidates: 2, questions: 2 }])
      const rows = await h.operator`
        select coworker_user_id, event_id, outcome, decision_id, route_id from mod_coworkers.coworker_event_observation
        where event_id = ${e.id} and coworker_user_id in ${h.operator([cw.id, cw2.id])} order by coworker_user_id`
      expect(rows.map((r) => ({ ...r }))).toEqual(
        [cw.id, cw2.id].sort().map((id) => ({ coworker_user_id: id, event_id: e.id, outcome: id === cw.id ? 'queued' : 'observed', decision_id: first.coworkers[id]!.decisionId, route_id: routes[0]!.id })),
      )

      const [logged] = await h.decisions(admin, [cw.id])
      expect(logged).toMatchObject({ status: 'enforced', outcome: 'decided', clefChoice: 'yes', clefConfidence: 0.81, requestedBy: admin.id, usedChoice: 'yes' })
      expect(logged!.input).toMatchObject({ coworkerUserId: cw.id, eventId: e.id, channel: h.channelName(launchOf(e)) })
      const [otherRow] = await h.decisions(admin, [cw2.id])
      expect(otherRow).toMatchObject({ clefChoice: 'no', requestedBy: admin.id })

      // One call on the author; on the co-worker whose it is, its own question afterwards (coworkers.event_tell).
      expect((await h.costRows([admin.id, cw.id, cw2.id])).sort((a, b) => a.userId.localeCompare(b.userId))).toEqual(
        [{ userId: admin.id, n: 1 }, { userId: cw.id, n: 1 }].sort((a, b) => a.userId.localeCompare(b.userId)),
      )

      await h.run(admin, 'decisions.label', { decision_id: logged!.id, choice: 'no' })
      const [labelled] = await h.decisions(admin, [cw.id])
      expect(labelled).toMatchObject({ humanChoice: 'no', labelledBy: admin.id, usedChoice: 'yes' })
      expect((await h.decisions(admin, [cw.id])).map((r) => [r.clefChoice, r.humanChoice])).toEqual([['yes', 'no']])
    } finally {
      other.stop()
    }
  })

  it('a co-worker with a spent daily cap is counted and left out; the route records how many were asked', async () => {
    const { admin, cw, cw2, view, gtm, event } = await setup()
    const e = await event('What is the price?')
    await h.spend(cw.id, 5)
    h.clef.answer = () => ['no', 0.9]
    await h.run(admin, 'coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: ['channel_message'] })
    await h.run(admin, 'coworkers.event_subscriptions_set', { user_id: cw2.id, event_kinds: ['channel_message'] })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await h.handle().events!.router.route(e, [view, gtm])).toMatchObject({
        outcome: 'decided',
        coworkers: { [cw.id]: { outcome: 'skipped_daily_cap' }, [cw2.id]: { outcome: 'observed' } },
      })
    } finally {
      error.mockRestore()
    }
    // This event's observations: Marketing skipped (its cap), GTM observed.
    const outcomes = async (id: string) => (await h.observations([id])).map((o) => o.outcome)
    expect(await outcomes(cw.id)).toEqual(['skipped_daily_cap'])
    expect(await outcomes(cw2.id)).toEqual(['observed'])
    // The tool counts them: every observation of the hour (other spec processes' public-channel messages included).
    const counts = async (id: string) => (await h.run<{ lastHour: Record<string, number> }>(admin, 'coworkers.event_subscriptions_get', { user_id: id })).lastHour
    const all = { cw: await h.lastHourCounts(cw.id), cw2: await h.lastHourCounts(cw2.id) }
    expect(await counts(cw.id)).toMatchObject({ skipped_daily_cap: all.cw.skipped_daily_cap, observed: all.cw.observed ?? 0 })
    expect(all.cw.skipped_daily_cap).toBeGreaterThanOrEqual(1)
    expect(await counts(cw2.id)).toMatchObject({ observed: all.cw2.observed })
    const routes = await h.operator`select candidates, questions from mod_coworkers.coworker_event_route where event_id = ${e.id} and author_user_id = ${admin.id}`
    expect(routes.map((r) => ({ ...r }))).toEqual([{ candidates: 2, questions: 1 }])
    expect(await h.decisions(admin, [cw.id])).toHaveLength(0)
    await h.run(admin, 'coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: [] })
    expect(await h.run(admin, 'coworkers.event_subscriptions_get', { user_id: cw.id })).toMatchObject({ kinds: ['channel_message', 'shared_mail', 'task_overdue', 'calendar', 'crm'].map((kind) => ({ kind, on: false })) })
  })
})

const launchOf = (e: { conversationId: string }) => e.conversationId
