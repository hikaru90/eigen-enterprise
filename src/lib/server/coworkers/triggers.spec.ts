import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { dbCoworkerIdentityStore } from './identity-store'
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

/**
 * When a message asks an AI co-worker for a turn (plan/phase-ai-coworkers.md C3): structure only —
 * an @handle token or DM membership — and exactly one turn per (co-worker, message), however often
 * and by however many processes it is heard.
 *
 * The trigger listener and the turn queue as boot starts them, on the test database (:5433): the
 * coworkers bundle's start(ctx) listening on Messages' live hub (both from their signed bundles,
 * events-fixtures.ts), the core's registry posting the reply as the co-worker, the core's
 * agent-runtime host (scripted). Channels are private with this test's people and co-workers: a
 * public channel is heard by every spec process, whose co-workers (switched on for events, the
 * kind enforced) would answer there too. Which message asks whom (coworkerTriggerFor, threadRootOf: pure)
 * is the module's own and specced in hikaru90/ee-mod-coworkers.
 */

const url = process.env.DATABASE_URL?.trim()

// Every test waits on Messages' NOTIFY and the started turns, while other spec processes share the database: a minute each.
describe.skipIf(!url)('the trigger listener and the turn queue', { timeout: 60_000 }, () => {
  let h: CoworkersHarness
  let olga: Person
  let bea: Person
  let carl: Person
  let mkt: Coworker
  let gtm: Coworker
  const mine = () => h.handle().listener.listening().filter((id) => id === mkt.id || id === gtm.id)

  beforeAll(async () => {
    h = await coworkersOnPostgres()
    await h.start()
  }, 60_000)
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    await h.reset()
    olga = await h.person('olga', 'admin', 'Olga Owner')
    bea = await h.person('bea', 'member', 'Bea Member')
    carl = await h.person('carl', 'member', 'Carl Member')
    mkt = await h.coworker({ key: 'marketing', name: 'Marketing', title: 'Marketing Manager', reportsTo: olga.id })
    gtm = await h.coworker({ key: 'gtm', name: 'GTM', title: 'Go-to-Market Manager', reportsTo: olga.id })
    await h.handle().reload()
  })

  it('an @mention in a channel queues one turn; the reply lands in the thread as the co-worker', async () => {
    expect(mine()).toEqual([gtm.id, mkt.id].sort())
    const launch = await h.channel(olga, 'launch', { private: true, members: [bea.id, mkt.id, gtm.id] })
    const message = await h.post(bea, launch, `@${mkt.slug} plan the launch`)
    await h.settle()
    expect(await h.runs([mkt.id, gtm.id])).toEqual([
      expect.objectContaining({
        coworkerUserId: mkt.id,
        triggerKind: 'mention',
        conversationId: launch,
        threadRootId: message,
        triggerMessageId: message,
        requestedByUserId: bea.id,
        status: 'done',
      }),
    ])
    expect(await h.thread(message)).toEqual([
      { authorId: bea.id, body: `@${mkt.slug} plan the launch` },
      { authorId: mkt.id, body: 'On it.' },
    ])
    expect(h.calls.map((c) => [c.agentId, c.sessionId, c.requestedBy])).toEqual([[mkt.agentId, `coworker:${mkt.id}:${launch}:${message}`, bea.id]])
  })

  it('a DM to a co-worker queues its turn and it answers in the DM itself', async () => {
    const dm = await h.dm(bea, [gtm.id])
    const message = await h.post(bea, dm, 'what do we charge?')
    await h.settle()
    expect(await h.runs([mkt.id, gtm.id])).toEqual([expect.objectContaining({ coworkerUserId: gtm.id, triggerKind: 'dm', threadRootId: null, triggerMessageId: message })])
    const page = await h.operator`select author_id, body, parent_id from mod_messages.messages where conversation_id = ${dm} order by created_at desc, id limit 10`
    expect(page.map((m) => [m.author_id, m.body, m.parent_id])).toEqual([
      [gtm.id, 'On it.', null],
      [bea.id, 'what do we charge?', null],
    ])
  })

  it('ignores its own messages, unmentioned co-workers and private channels it is not in', async () => {
    const general = await h.channel(olga, 'general', { private: true, members: [bea.id, carl.id, mkt.id, gtm.id] })
    const lead = await h.channel(olga, 'leadership', { private: true, members: [bea.id] })
    await h.asCoworker(mkt, 'messages.post', { conversation_id: general, body: `@${mkt.slug} reminder to myself` })
    await h.post(bea, general, 'nobody is mentioned here')
    await h.post(bea, lead, `@${mkt.slug} can you see this?`)
    await h.settle()
    expect(await h.runs([mkt.id, gtm.id])).toEqual([])
    expect(h.calls).toEqual([])
  })

  it('a switched-off co-worker is not asked, even by a process that still listens as it', async () => {
    // Switched off in the database without this process hearing of it (another process's change): it still listens as Marketing.
    await dbCoworkerIdentityStore.updateCoworker(mkt.id, { profile: { enabled: false, updatedAt: new Date() } })
    expect(mine()).toContain(mkt.id)
    const general = await h.channel(olga, 'general', { private: true, members: [bea.id, carl.id, mkt.id, gtm.id] })
    await h.post(bea, general, `@${mkt.slug} hello?`)
    await h.settle()
    expect(await h.runs([mkt.id, gtm.id])).toEqual([])
    await h.handle().reload()
    expect(mine()).toEqual([gtm.id])
  })

  it('the same message heard twice, and by two processes, queues exactly one turn', async () => {
    // A second app process: its own turns and listener (a second instance of the bundle) on the same hub, the same queue.
    const other = await h.secondProcess()
    try {
      expect(other.handle.listener.listening()).toEqual(expect.arrayContaining([mkt.id, gtm.id]))
      const general = await h.channel(olga, 'general', { private: true, members: [bea.id, carl.id, mkt.id, gtm.id] })
      const message = await h.post(bea, general, `@${gtm.slug} price it`)
      // A LISTEN reconnect re-dispatches the event: heard again by both.
      const [event] = await h.operator`select id from mod_messages.message_events where message_id = ${message} and kind = 'message.created'`
      await (await h.hub()).dispatch(Number(event!.id))
      await h.settle()
      await other.handle.turns.idle()
      expect((await h.runs([gtm.id])).filter((r) => r.triggerMessageId === message)).toHaveLength(1)
      expect(h.calls).toHaveLength(1)
      expect((await h.thread(message)).filter((m) => m.authorId === gtm.id)).toHaveLength(1)
    } finally {
      other.stop()
    }
  })

  it('turns of one co-worker in one thread run one at a time, in trigger order', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let running = 0
    let most = 0
    h.turns.script = async (call, n) => {
      running += 1
      most = Math.max(most, running)
      if (n === 1) await gate
      running -= 1
      return `answer ${n} to ${call.input.split('\n').at(-1)}`
    }
    const general = await h.channel(olga, 'general', { private: true, members: [bea.id, carl.id, mkt.id, gtm.id] })
    const root = await h.post(bea, general, `@${mkt.slug} first`)
    await new Promise((r) => setTimeout(r, 200))
    await h.post(carl, general, `@${mkt.slug} second`, root)
    await h.post(bea, general, `@${mkt.slug} third`, root)
    await new Promise((r) => setTimeout(r, 300))
    release()
    await h.settle()
    expect(most).toBe(1)
    expect((await h.thread(root)).filter((m) => m.authorId === mkt.id).map((m) => m.body)).toEqual([
      `answer 1 to @${mkt.slug} first`,
      `answer 2 to @${mkt.slug} second`,
      `answer 3 to @${mkt.slug} third`,
    ])
  })

  it('stop: nothing new is heard or claimed', async () => {
    const stopped = h.handle()
    h.stop()
    try {
      expect(stopped.listener.listening()).toEqual([])
      const general = await h.channel(olga, 'general', { private: true, members: [bea.id, carl.id, mkt.id, gtm.id] })
      await h.post(bea, general, `@${mkt.slug} anyone?`)
      await new Promise((r) => setTimeout(r, 500))
      await stopped.turns.idle()
      expect(await h.runs([mkt.id, gtm.id])).toEqual([])
    } finally {
      await h.start()
    }
  })
})
