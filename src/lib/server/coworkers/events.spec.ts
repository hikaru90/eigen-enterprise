import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { dbCoworkerIdentityStore } from './identity-store'
import { coworkersOnPostgres, type Coworker, type CoworkersHarness, type Person } from './events-fixtures'

type Switches = { decision: unknown; source: unknown; enforced: boolean; ledgerDown: boolean; authorRefusal: Map<string, string> }
// The decision slot on the mock gateway's decision endpoint, and the company's AI source, as the harness sets them.
vi.mock('$lib/server/llm/slots', async (orig) => {
  const actual = (await orig()) as typeof import('$lib/server/llm/slots')
  const sw = () => (globalThis as Record<string, Switches | undefined>).__eeCoworkerEventsSpec
  return {
    ...actual,
    resolveSlot: async (...a: Parameters<typeof actual.resolveSlot>) => (a[0] === 'decision' && sw()?.decision ? sw()!.decision : actual.resolveSlot(...a)),
    companySlotSource: async (...a: Parameters<typeof actual.companySlotSource>) => sw()?.source ?? actual.companySlotSource(...a),
  }
})
// The promotion: the core's catalog with coworkers.event_mine enforced, while the harness says so.
vi.mock('../../../../modules/decision-kinds', async (orig) => {
  const actual = (await orig()) as typeof import('../../../../modules/decision-kinds')
  const { defineDecisionKind } = await import('$lib/server/decisions/kind')
  const { COWORKER_EVENT_MINE_DEF } = await import('../../../../modules/locked-decision-kinds/coworkers')
  const promoted = defineDecisionKind({ ...COWORKER_EVENT_MINE_DEF, status: 'enforced' } as never)
  const sw = () => (globalThis as Record<string, Switches | undefined>).__eeCoworkerEventsSpec
  return {
    ...actual,
    DECISION_KINDS: { list: () => actual.DECISION_KINDS.list(), get: (id: string) => (id === 'coworkers.event_mine' && sw()?.enforced ? promoted : actual.DECISION_KINDS.get(id)) },
  }
})
// The core's cost ledger, failing while the harness says so.
vi.mock('$lib/server/agent/ledger-spend', async (orig) => {
  const actual = (await orig()) as typeof import('$lib/server/agent/ledger-spend')
  const sw = () => (globalThis as Record<string, Switches | undefined>).__eeCoworkerEventsSpec
  return {
    ...actual,
    ledgerSpentUsdToday: async (userId: string) => {
      if (sw()?.ledgerDown) throw new Error('ledger down')
      return actual.ledgerSpentUsdToday(userId)
    },
  }
})
// The core's member daily cap, refusing the authors the harness names.
vi.mock('$lib/server/llm/member-daily-cap', async (orig) => {
  const actual = (await orig()) as typeof import('$lib/server/llm/member-daily-cap')
  const { LlmDailyCapError } = await import('$lib/server/llm/errors')
  const sw = () => (globalThis as Record<string, Switches | undefined>).__eeCoworkerEventsSpec
  return {
    ...actual,
    assertGatewayCallWithinMemberDailyCap: async (userId: string) => {
      const refusal = sw()?.authorRefusal.get(userId)
      if (refusal) throw new LlmDailyCapError({ capUsd: 1, spentUsd: 1, message: refusal })
      return actual.assertGatewayCallWithinMemberDailyCap(userId)
    },
  }
})

/**
 * C7 · event reactions, routed once (plan/phase-ai-coworkers.md §8, owner 2026-11-24): the
 * subscription, ONE Clef call per message for every co-worker it could be for (billed to the
 * author), one decision row and one counted outcome per co-worker, the caps counted and visible,
 * and acting only behind the kind's status.
 *
 * On the test database (:5433) with the co-workers and Messages modules from their signed bundles
 * (events-fixtures.ts): the event router and the channel-message source are the ones the coworkers
 * bundle's start(ctx) composed (its handle's `events` and `events.router`), on the core's decision
 * log and Clef path (the mock gateway's decision endpoint), the core's cost ledger (activity_call_log)
 * and member daily cap, the module's tables. Which messages are a co-worker's events
 * (channelMessageEvent) and the kind's prompt are the module's own, specced in
 * hikaru90/ee-mod-coworkers.
 */

const url = process.env.DATABASE_URL?.trim()

type View = { id: string; dailyCapUsd: number }
type Outcome = { outcome: string; routeId?: string; coworkers?: Record<string, { outcome: string; decisionId: string | null; runId: string | null }> }

// Every test waits on Messages' NOTIFY and the started turns, while other spec processes share the database: a minute each.
describe.skipIf(!url)('C7 · event reactions on the started co-worker turns', { timeout: 60_000 }, () => {
  let h: CoworkersHarness
  let olga: Person
  let bea: Person
  let mkt: Coworker
  let gtm: Coworker
  let launch: string
  let mktView: View
  let gtmView: View

  beforeAll(async () => {
    h = await coworkersOnPostgres()
    await h.start()
  }, 60_000)
  afterAll(async () => {
    await h?.close()
  })
  // Switched off again at once: a co-worker switched on (the kind maybe enforced) is a member of every
  // public channel, and other spec processes post there.
  afterEach(async () => {
    await h?.reset()
  })
  beforeEach(async () => {
    await h.reset()
    olga = await h.person('olga', 'admin', 'Olga Owner')
    bea = await h.person('bea', 'member', 'Bea Member')
    mkt = await h.coworker({ key: 'marketing', name: 'Marketing', title: 'Marketing Manager', accountabilities: ['Launch communication', 'The blog'], lens: 'Is it on-brand and on time?', reportsTo: bea.id, dailyCapUsd: 2 })
    gtm = await h.coworker({ key: 'gtm', name: 'GTM', title: 'GTM Lead', accountabilities: ['Pricing'], lens: 'Does it sell?', reportsTo: bea.id, dailyCapUsd: 2 })
    await h.handle().reload()
    // A private channel: only this test's co-workers are its members (the shared database keeps other runs' co-workers).
    launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id, gtm.id] })
    mktView = await h.run<View>(olga, 'coworkers.get', { user_id: mkt.id })
    gtmView = await h.run<View>(olga, 'coworkers.get', { user_id: gtm.id })
  })

  const router = () => h.handle().events!.router
  const subscribe = (...cws: Coworker[]) => Promise.all(cws.map((cw) => h.run(olga, 'coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: ['channel_message'] })))
  /** Bea's message in #launch, posted before anyone is switched on (so only the test routes it), as the event a source makes of it. */
  const ev = async (body = 'We need the launch post drafted by Friday.', opts: { settle?: boolean } = {}) => {
    const id = await h.post(bea, launch, body)
    if (opts.settle !== false) await h.settle()
    return {
      kind: 'channel_message',
      id,
      conversationId: launch,
      channelName: h.channelName(launch),
      privateChannel: false,
      threadRootId: id,
      isReply: false,
      authorId: bea.id,
      authorName: 'Bea Member',
      body,
      at: new Date().toISOString(),
    }
  }
  const route = async (event: unknown, candidates: View[], via = router()) => (await via.route(event, candidates)) as Outcome
  const mineListening = async () => (await router().listening('channel_message')).map((v) => v.id).filter((id) => id === mkt.id || id === gtm.id)

  describe('CoworkerEventRouter: the assistant routes each event once', () => {
    it('nobody switched on: nothing listens, nothing is asked', async () => {
      expect(await mineListening()).toEqual([])
      expect(h.clefRequests()).toEqual([])
    })

    it('listening: only the enabled co-workers switched on for the kind', async () => {
      await subscribe(mkt, gtm)
      await dbCoworkerIdentityStore.updateCoworker(gtm.id, { profile: { enabled: false, updatedAt: new Date() } })
      expect(await mineListening()).toEqual([mkt.id])
    })

    it('shadow: ONE Clef call for every candidate, billed to the author; one observed decision row per co-worker; nothing queued', async () => {
      const e = await ev()
      h.clef.answer = (_id, n) => (n === 0 ? ['yes', 0.82] : ['no', 0.7])
      await subscribe(mkt, gtm)
      const out = await route(e, [mktView, gtmView])
      expect(out).toMatchObject({ outcome: 'decided', coworkers: { [mkt.id]: { outcome: 'observed', runId: null }, [gtm.id]: { outcome: 'observed', runId: null } } })
      expect(h.clefRequests()).toHaveLength(1)
      const call = h.clefRequests()[0]!
      expect(call.state).toContain('We need the launch post drafted by Friday.')
      expect(call.state).not.toContain('Marketing Manager')
      expect(Object.keys(call.questions)).toEqual(['q0', 'q1'])
      expect(call.questions.q0!.instructions).toContain('Title: Marketing Manager')
      expect(call.questions.q1!.instructions).toContain('Title: GTM Lead')
      // Billed to the author: one call on Bea's cost log, nothing on the co-workers'.
      expect(await h.costRows([bea.id, mkt.id, gtm.id])).toEqual([{ userId: bea.id, n: 1 }])

      const rows = await h.decisions(olga, [mkt.id, gtm.id])
      expect(rows).toEqual([
        expect.objectContaining({ kind: 'coworkers.event_mine', status: 'shadow', outcome: 'observed', clefChoice: 'yes', clefConfidence: 0.82, requestedBy: bea.id, subjectUserId: mkt.id, usedChoice: null }),
        expect.objectContaining({ kind: 'coworkers.event_mine', status: 'shadow', outcome: 'observed', clefChoice: 'no', requestedBy: bea.id, subjectUserId: gtm.id }),
      ])
      expect(rows[0]!.input).toMatchObject({ coworkerUserId: mkt.id, eventId: e.id, excerpt: 'We need the launch post drafted by Friday.' })
      const routes = await h.routes([bea.id])
      expect(routes).toEqual([expect.objectContaining({ eventId: e.id, authorUserId: bea.id, outcome: 'decided', candidates: 2, questions: 2 })])
      const obs = await h.observations([mkt.id, gtm.id])
      expect(obs.map((o) => [o.coworkerUserId, o.outcome, o.decisionId, o.routeId]).sort()).toEqual(
        [
          [mkt.id, 'observed', rows[0]!.id, routes[0]!.id],
          [gtm.id, 'observed', rows[1]!.id, routes[0]!.id],
        ].sort(),
      )
      expect(await h.runsHere([mkt.id, gtm.id])).toHaveLength(0)
    })

    it('once across two processes and redeliveries: one route, one call, one row per co-worker', async () => {
      const e = await ev()
      h.clef.answer = (_id, n) => (n === 0 ? ['yes', 0.9] : ['no', 0.9])
      await subscribe(mkt, gtm)
      const other = await h.secondProcess()
      try {
        const [a, b] = await Promise.all([route(e, [mktView, gtmView]), route(e, [mktView, gtmView], other.handle.events!.router)])
        expect([a.outcome, b.outcome].sort()).toEqual(['decided', 'duplicate'])
        expect(await route(e, [mktView, gtmView])).toEqual({ outcome: 'duplicate' })
      } finally {
        other.stop()
      }
      expect(h.clefRequests()).toHaveLength(1)
      expect(await h.decisions(olga, [mkt.id, gtm.id])).toHaveLength(2)
      expect(await h.observations([mkt.id, gtm.id])).toHaveLength(2)
    })

    it('there is no hourly limit any more: every message is routed', async () => {
      h.clef.answer = () => ['no', 0.9]
      const events = []
      for (let n = 0; n < 25; n++) events.push(await ev(`status note ${n}`, { settle: false }))
      await h.settle()
      await subscribe(mkt)
      for (const e of events) expect(await route(e, [mktView])).toMatchObject({ outcome: 'decided' })
      expect(h.clefRequests()).toHaveLength(25)
      const outcomes = (await h.observations([mkt.id])).map((o) => o.outcome)
      expect(outcomes.filter((o) => o === 'observed')).toHaveLength(25)
      expect(outcomes.filter((o) => o === 'skipped_rate_limit')).toHaveLength(0)
      // What the tool counts is every observation of the hour (other spec processes' public-channel messages included).
      const counted = await h.run<{ lastHour: Record<string, number> }>(olga, 'coworkers.event_subscriptions_get', { user_id: mkt.id })
      const all = await h.lastHourCounts(mkt.id)
      expect(counted.lastHour).toMatchObject({ observed: all.observed, skipped_rate_limit: 0 })
      expect(all.observed).toBeGreaterThanOrEqual(25)
    }, 60_000)

    it('a co-worker whose own daily cap is spent is left out of the question set and counted skipped_daily_cap', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const e = await ev()
        await h.spend(mkt.id, 2.5)
        await subscribe(mkt, gtm)
        const out = await route(e, [mktView, gtmView])
        expect(out).toMatchObject({ outcome: 'decided', coworkers: { [mkt.id]: { outcome: 'skipped_daily_cap', decisionId: null }, [gtm.id]: { outcome: 'observed' } } })
        expect(Object.keys(h.clefRequests()[0]!.questions)).toEqual(['q0'])
        expect(h.clefRequests()[0]!.questions.q0!.instructions).toContain('GTM Lead')
        expect((await h.decisions(olga, [mkt.id, gtm.id])).map((r) => r.subjectUserId)).toEqual([gtm.id])
        expect((await h.observations([mkt.id])).at(0)).toMatchObject({ outcome: 'skipped_daily_cap', error: 'the daily AI budget is spent (2.5 >= 2 USD today, UTC)' })
        expect((await h.routes([bea.id]))[0]).toMatchObject({ candidates: 2, questions: 1 })
        expect(error).toHaveBeenCalled()
      } finally {
        error.mockRestore()
      }
    })

    it('every candidate capped: no call, each counted, the route says why; never retried', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const e = await ev()
        await h.spend(mkt.id, 9)
        await h.spend(gtm.id, 9)
        await subscribe(mkt, gtm)
        expect(await route(e, [mktView, gtmView])).toMatchObject({ outcome: 'skipped_daily_cap' })
        expect(h.clefRequests()).toEqual([])
        expect((await h.observations([mkt.id, gtm.id])).map((o) => o.outcome)).toEqual(['skipped_daily_cap', 'skipped_daily_cap'])
        expect(await route(e, [mktView, gtmView])).toEqual({ outcome: 'duplicate' })
      } finally {
        error.mockRestore()
      }
    })

    it('the author’s daily AI cap spent: the route is skipped, every candidate counted skipped_author_cap, logged loud', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const e = await ev()
        h.switches.authorRefusal.set(bea.id, 'today’s 1 USD are spent')
        await subscribe(mkt, gtm)
        expect(await route(e, [mktView, gtmView])).toMatchObject({
          outcome: 'skipped_author_cap',
          coworkers: { [mkt.id]: { outcome: 'skipped_author_cap' }, [gtm.id]: { outcome: 'skipped_author_cap' } },
        })
        expect(h.clefRequests()).toEqual([])
        expect(await h.decisions(olga, [mkt.id, gtm.id])).toHaveLength(0)
        expect((await h.routes([bea.id]))[0]).toMatchObject({ outcome: 'skipped_author_cap', error: 'the author’s daily AI budget is spent: today’s 1 USD are spent' })
        expect((await h.observations([mkt.id, gtm.id])).every((o) => o.error === 'the author’s daily AI budget is spent: today’s 1 USD are spent')).toBe(true)
        expect(error).toHaveBeenCalled()
      } finally {
        error.mockRestore()
      }
    })

    it('a Clef failure in shadow is logged on every co-worker’s decision row and counted failed', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const e = await ev()
        h.clef.fail = true
        await subscribe(mkt, gtm)
        expect(await route(e, [mktView, gtmView])).toMatchObject({ outcome: 'decided', coworkers: { [mkt.id]: { outcome: 'failed' }, [gtm.id]: { outcome: 'failed' } } })
        const rows = await h.decisions(olga, [mkt.id, gtm.id])
        expect(rows.map((r) => r.outcome)).toEqual(['observed', 'observed'])
        for (const r of rows) expect(r.clefError).toContain('gateway down')
        expect(await h.runsHere([mkt.id, gtm.id])).toHaveLength(0)
      } finally {
        error.mockRestore()
      }
    })

    it('a failure outside the decision (the store, the ledger) marks every unfinished co-worker and the route failed', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const e = await ev()
        await subscribe(mkt)
        h.switches.ledgerDown = true
        expect(await route(e, [mktView])).toMatchObject({ outcome: 'failed', coworkers: { [mkt.id]: { outcome: 'failed' } } })
        expect((await h.routes([bea.id]))[0]).toMatchObject({ outcome: 'failed', error: 'ledger down' })
        expect((await h.observations([mkt.id]))[0]).toMatchObject({ outcome: 'failed', error: 'ledger down' })
      } finally {
        error.mockRestore()
      }
    })

    it('enforced (the promotion): each "yes" queues exactly one event run in the event’s thread; a "no" queues nothing', async () => {
      const e = await ev()
      h.switches.enforced = true
      h.clef.answer = (_id, n) => (n === 0 ? ['yes', 0.9] : ['no', 0.9])
      await subscribe(mkt, gtm)
      const out = await route(e, [mktView, gtmView])
      expect(out).toMatchObject({ outcome: 'decided', coworkers: { [mkt.id]: { outcome: 'queued' }, [gtm.id]: { outcome: 'observed' } } })
      const runs = await h.runsHere([mkt.id, gtm.id])
      expect(runs).toHaveLength(1)
      expect(runs[0]).toMatchObject({
        coworkerUserId: mkt.id,
        triggerKind: 'event',
        conversationId: launch,
        threadRootId: e.id,
        triggerMessageId: e.id,
        requestedByUserId: bea.id,
        triggerKey: `event:channel_message:${e.id}`,
      })
      // The queued run is started in this process (its turn runs: the co-worker answers).
      expect(out.coworkers![mkt.id]!.runId).toBe(runs[0]!.id)
      await h.settle()
      expect((await h.runsHere([mkt.id]))[0]).toMatchObject({ id: runs[0]!.id, status: 'done' })
      expect((await h.decisions(olga, [mkt.id, gtm.id])).map((r) => [r.subjectUserId, r.status, r.outcome, r.usedChoice, r.usedSource])).toEqual([
        [mkt.id, 'enforced', 'decided', 'yes', 'jev'],
        [gtm.id, 'enforced', 'decided', 'no', 'jev'],
      ])
    })

    it('refuses an event with no candidate (the source routes only when someone could be its)', async () => {
      await expect(router().route(await ev(), [])).rejects.toThrow(/at least one candidate/)
    })
  })

  describe('ChannelMessageSource', () => {
    it('a heard message is routed once to the co-workers it is an event for; a mention or no access leaves a co-worker out', async () => {
      h.clef.answer = (_id, n) => (n === 0 ? ['yes', 0.9] : ['no', 0.9])
      await subscribe(mkt, gtm)
      const m1 = await h.post(bea, launch, 'We need the launch post drafted by Friday.')
      await h.settle()
      expect((await h.observations([mkt.id, gtm.id])).filter((o) => o.eventId === m1).map((o) => o.coworkerUserId).sort()).toEqual([mkt.id, gtm.id].sort())
      // @gtm: a C3 turn for GTM, still an event for Marketing.
      const m2 = await h.post(bea, launch, `@${gtm.slug} what is the price?`)
      await h.settle()
      expect((await h.observations([mkt.id, gtm.id])).filter((o) => o.eventId === m2).map((o) => o.coworkerUserId)).toEqual([mkt.id])
      // Marketing has no access to a private channel it was not invited to: GTM only.
      const pricing = await h.channel(olga, 'pricing', { private: true, members: [bea.id, gtm.id] })
      const m3 = await h.post(bea, pricing, 'We need the launch post drafted by Friday.')
      // Neither may read it: no event.
      const board = await h.channel(olga, 'board', { private: true, members: [bea.id] })
      const m4 = await h.post(bea, board, 'We need the launch post drafted by Friday.')
      const m5 = await h.post(bea, launch, `@${mkt.slug} @${gtm.slug} both of you`)
      const m6 = await h.asCoworker(gtm, 'messages.post', { conversation_id: launch, body: 'We need the launch post drafted by Friday.' })
      await h.settle()
      expect((await h.observations([mkt.id, gtm.id])).filter((o) => o.eventId === m3).map((o) => o.coworkerUserId)).toEqual([gtm.id])
      const routed = [...(await h.routes([bea.id])), ...(await h.routes([gtm.id]))].map((r) => r.eventId)
      expect(routed).toEqual([m1, m2, m3])
      expect(routed).not.toContain(m4)
      expect(routed).not.toContain(m5)
      expect(routed).not.toContain((m6 as { message?: { id: string } }).message?.id)
    })

    it('every co-worker’s frame of one message: one route, one call (one process)', async () => {
      h.clef.answer = (_id, n) => (n === 0 ? ['yes', 0.9] : ['no', 0.9])
      await subscribe(mkt, gtm)
      const m = await h.post(bea, launch, 'We need the launch post drafted by Friday.')
      await h.settle()
      // Heard again (a LISTEN reconnect re-dispatches it): the same route.
      const [event] = await h.operator`select id from mod_messages.message_events where message_id = ${m} and kind = 'message.created'`
      await (await h.hub()).dispatch(Number(event!.id))
      await h.settle()
      expect(h.clefRequests()).toHaveLength(1)
      expect(await h.routes([bea.id])).toHaveLength(1)
    })

    it('nobody switched on: the message is not even looked at', async () => {
      await h.post(bea, launch, 'We need the launch post drafted by Friday.')
      await h.settle()
      expect(h.clefRequests()).toEqual([])
      expect(await h.routes([bea.id])).toEqual([])
      expect(await h.observations([mkt.id, gtm.id])).toEqual([])
    })
  })
})
