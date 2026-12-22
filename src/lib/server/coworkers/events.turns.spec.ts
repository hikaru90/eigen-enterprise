import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { coworkersOnPostgres, type Coworker, type CoworkersHarness, type Person } from './events-fixtures'

// The decision slot on the mock gateway's decision endpoint, and the company's AI source, as the harness sets them.
vi.mock('$lib/server/llm/slots', async (orig) => {
  const actual = (await orig()) as typeof import('$lib/server/llm/slots')
  const sw = () => (globalThis as Record<string, { decision: unknown; source: unknown } | undefined>).__eeCoworkerEventsSpec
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
  const sw = () => (globalThis as Record<string, { enforced: boolean } | undefined>).__eeCoworkerEventsSpec
  return {
    ...actual,
    DECISION_KINDS: { list: () => actual.DECISION_KINDS.list(), get: (id: string) => (id === 'coworkers.event_mine' && sw()?.enforced ? promoted : actual.DECISION_KINDS.get(id)) },
  }
})

/**
 * C7 end to end on the test database (:5433): Messages and the co-worker turns from their signed
 * bundles (events-fixtures.ts), the core's decision log and Clef path (the mock gateway's decision
 * endpoint on a real HTTP port), the core's agent-runtime host (scripted). A person's message in a
 * channel Marketing is a member of, not mentioning it, is heard on Messages' live hub (one frame
 * per co-worker) and is routed once: one Clef call, one coworkers.event_mine decision per co-worker
 * switched on, billed to the author. In shadow (as shipped) nothing else happens. With the kind
 * enforced in the core's catalog (the promotion), Clef's "yes" queues one 'event' run that answers
 * in the message's thread as the co-worker.
 *
 * Moved from the in-memory Messages and turns (the module's internals, now in hikaru90/ee-mod-coworkers):
 * the people and co-workers are this run's rows; channels are private where a test counts who is
 * asked (the shared test database keeps other runs' co-workers, switched on, in every public channel).
 */

const url = process.env.DATABASE_URL?.trim()

// Every test waits on Messages' NOTIFY and the started turns, while other spec processes share the database: a minute each.
describe.skipIf(!url)('event reactions through the messages hub (C7)', { timeout: 60_000 }, () => {
  let h: CoworkersHarness
  let olga: Person
  let bea: Person
  let mkt: Coworker
  let gtm: Coworker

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
    h.turns.script = () => 'I will draft the launch post by Thursday.'
    olga = await h.person('olga', 'admin', 'Olga Owner')
    bea = await h.person('bea', 'member', 'Bea Member')
    mkt = await h.coworker({ key: 'marketing', name: 'Marketing', title: 'Marketing Manager', reportsTo: olga.id })
    gtm = await h.coworker({ key: 'gtm', name: 'GTM', title: 'Go-to-Market Manager', reportsTo: olga.id })
    await h.handle().reload()
  })

  const subscribe = (...cws: Coworker[]) => Promise.all(cws.map((cw) => h.run(olga, 'coworkers.event_subscriptions_set', { user_id: cw.id, event_kinds: ['channel_message'] })))

  it('shadow (as shipped): an unmentioned message is one logged decision, and nothing is acted on', async () => {
    await subscribe(mkt)
    // GTM is invited too (a member) but not switched on. Private: in a public channel other spec
    // processes' co-workers, switched on, would be asked as well.
    const launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id, gtm.id] })
    const message = await h.post(bea, launch, 'We need the launch post drafted by Friday.')
    await h.settle()

    expect(h.clefRequests()).toHaveLength(1)
    expect(Object.keys(h.clefRequests()[0]!.questions)).toHaveLength(1)
    const rows = await h.decisions(olga, [mkt.id, gtm.id])
    expect(rows).toEqual([
      expect.objectContaining({ kind: 'coworkers.event_mine', status: 'shadow', outcome: 'observed', clefChoice: 'yes', subjectUserId: mkt.id, requestedBy: bea.id }),
    ])
    expect(rows[0]!.input).toMatchObject({ eventId: message, conversationId: launch, channel: h.channelName(launch) })
    // GTM is a member too but not switched on: it decides nothing.
    expect(rows.filter((r) => r.subjectUserId === gtm.id)).toHaveLength(0)
    expect(await h.runsHere([mkt.id, gtm.id])).toEqual([])
    expect(h.calls.filter((c) => c.agentId === mkt.agentId || c.agentId === gtm.agentId)).toEqual([])
    expect((await h.thread(message)).map((m) => m.authorId)).toEqual([bea.id])
  })

  it('two co-workers switched on: every frame of the message routes it once — one call, one row each', async () => {
    await subscribe(mkt, gtm)
    const launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id, gtm.id] })
    const message = await h.post(bea, launch, 'What should the launch price be?')
    await h.settle()
    expect(h.clefRequests()).toHaveLength(1)
    expect(Object.keys(h.clefRequests()[0]!.questions)).toHaveLength(2)
    expect((await h.decisions(olga, [mkt.id, gtm.id])).map((r) => r.subjectUserId).sort()).toEqual([gtm.id, mkt.id].sort())
    expect(await h.routes([bea.id])).toEqual([expect.objectContaining({ eventId: message, outcome: 'decided', candidates: 2, questions: 2, authorUserId: bea.id })])
    expect(await h.runsHere([mkt.id, gtm.id])).toEqual([])
  })

  it('a mention is a C3 turn, never an event; a co-worker’s message is never an event', async () => {
    await subscribe(mkt)
    const launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id, gtm.id] })
    await h.post(bea, launch, `@${mkt.slug} draft the post`)
    await h.asCoworker(gtm, 'messages.post', { conversation_id: launch, body: 'pricing is $12 per seat' })
    await h.settle()
    expect(await h.decisions(olga, [mkt.id, gtm.id])).toEqual([])
    expect(await h.routes([bea.id, gtm.id])).toEqual([])
    expect((await h.runsHere([mkt.id, gtm.id])).map((r) => r.triggerKind)).toEqual(['mention'])
  })

  it('a private channel the co-worker was not invited to is not its event', async () => {
    await subscribe(mkt)
    const lead = await h.channel(olga, 'leadership', { private: true, members: [bea.id] })
    const campaigns = await h.channel(olga, 'campaigns', { private: true, members: [bea.id, mkt.id] })
    await h.post(bea, lead, 'Salary bands for next year.')
    const message = await h.post(bea, campaigns, 'The Q1 campaign brief is due.')
    await h.settle()
    const rows = await h.decisions(olga, [mkt.id])
    expect(rows.map((r) => r.input.eventId)).toEqual([message])
    // A private channel's text is not kept in the log.
    expect(rows[0]!.input).toMatchObject({ privateChannel: true })
    expect(rows[0]!.input).not.toHaveProperty('excerpt')
  })

  it('switched off: the message is heard and no decision is made', async () => {
    const launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id, gtm.id] })
    await h.post(bea, launch, 'We need the launch post drafted by Friday.')
    await h.settle()
    expect(h.clefRequests()).toEqual([])
    expect(await h.decisions(olga, [mkt.id, gtm.id])).toEqual([])
    expect(await h.routes([bea.id])).toEqual([])
  })

  it('enforced (the promotion): Clef’s "yes" queues one event run that answers in the thread as the co-worker', async () => {
    h.switches.enforced = true
    await subscribe(mkt)
    const launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id, gtm.id] })
    const message = await h.post(bea, launch, 'We need the launch post drafted by Friday.')
    await h.settle()

    const runs = await h.runsHere([mkt.id, gtm.id])
    expect(runs).toEqual([
      expect.objectContaining({ coworkerUserId: mkt.id, triggerKind: 'event', triggerKey: `event:channel_message:${message}`, threadRootId: message, status: 'done' }),
    ])
    const calls = h.calls.filter((c) => runs.some((r) => c.sessionId.endsWith(`:run:${r.id}`)))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.sessionId).toBe(`coworker:${mkt.id}:run:${runs[0]!.id}`)
    expect(calls[0]!.system).toContain('Nobody @mentioned you; you noticed it because it looks like yours to act on:\nWe need the launch post drafted by Friday.')
    expect(calls[0]!.system).toContain('posted for you as a reply in this thread')
    expect(await h.thread(message)).toEqual([
      { authorId: bea.id, body: 'We need the launch post drafted by Friday.' },
      { authorId: mkt.id, body: 'I will draft the launch post by Thursday.' },
    ])
    // Its reply is not an event for itself; the run reached the accountable human's Needs you.
    expect(await h.runsHere([mkt.id, gtm.id])).toHaveLength(1)
    expect((await h.notices([runs[0]!.id])).map((n) => n.userId)).toEqual([olga.id])
  })

  it('enforced: a "no" queues nothing', async () => {
    h.switches.enforced = true
    h.clef.answer = () => ['no', 0.9]
    await subscribe(mkt)
    const launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id] })
    await h.post(bea, launch, 'Thanks all, great week!')
    await h.settle()
    expect(await h.runsHere([mkt.id, gtm.id])).toEqual([])
    expect(h.calls).toEqual([])
  })
})
