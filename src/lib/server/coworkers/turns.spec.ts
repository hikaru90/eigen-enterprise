import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { setUpTurnsFixture, type TurnsFixture } from './test-fixtures'

/**
 * The co-worker turn and its budgets (plan/phase-ai-coworkers.md §6, C3): a
 * thread allows THREAD_TURN_BUDGET (8) co-worker turns without a person; the daily
 * cap and a model failure stop a turn. Never silently — a note as the
 * co-worker @mentions its accountable human (here Olga, @olga<tag>) — and
 * never retried.
 *
 * The co-workers and Messages modules ship from their own repos (modules.lock.json): their bundles
 * run on the core kernel and the test database (test-fixtures.ts), the turns started by the
 * co-workers bundle's start(), a scripted agent runtime in ctx.agentRuntime.
 */

const THREAD_TURN_BUDGET = 8
const DATABASE_URL = process.env.DATABASE_URL?.trim()

vi.mock('$lib/server/capture/capture-enrich-worker', () => ({ scheduleCaptureEnrichWorker: () => {} }))

const lastLine = (input: string) => input.split('\n').at(-1) ?? ''

describe.skipIf(!DATABASE_URL)('co-worker turns', () => {
  let fx: TurnsFixture

  beforeAll(async () => {
    fx = await setUpTurnsFixture({ scriptedCosts: true, company: { name: 'Kindred Labs', profile: 'We build calm software.', brandVoice: 'warm, plain, direct' } })
  }, 60_000)

  afterEach(async () => {
    await fx.settle()
    fx.calls.length = 0
    fx.costs.clear()
    fx.aiSource = 'byok'
  })

  afterAll(async () => {
    await fx?.tearDown()
  })

  describe('the thread budget', () => {
    it(`a co-worker ping-pong stops after ${THREAD_TURN_BUDGET} turns with one visible note; a person's reply opens the budget again`, async () => {
      // Each answers by pulling in the other: an endless loop without the budget.
      fx.script = (call, n) => (call.agentId === fx.mkt.agentId ? `ping ${n} @${fx.gtm.slug}` : `pong ${n} @${fx.mkt.slug}`)
      const mark = await fx.mark()
      const launch = await fx.channel(fx.olga.id, 'launch')
      const root = await fx.post(fx.bea.id, launch.id, `@${fx.mkt.slug} kick off the launch`)
      await fx.settle()

      expect(fx.calls).toHaveLength(THREAD_TURN_BUDGET)
      const thread = await fx.thread(root.id)
      expect(thread.map((m) => m.authorId)).toEqual([
        fx.bea.id,
        ...Array.from({ length: THREAD_TURN_BUDGET }, (_, i) => (i % 2 === 0 ? fx.mkt.id : fx.gtm.id)),
        fx.mkt.id,
      ])
      const note = thread.at(-1)!
      expect(note.body).toContain(`this thread had ${THREAD_TURN_BUDGET} AI co-worker turns in a row without a person`)
      expect(note.body).toContain(`@${fx.olga.handle}`)
      const rows = await fx.runsSince(mark)
      expect(rows.map((r) => r.status)).toEqual([...Array<string>(THREAD_TURN_BUDGET).fill('done'), 'stopped'])
      expect(rows.at(-1)).toMatchObject({ stopReason: 'thread_budget', error: expect.stringContaining('budget 8') })
      // The turns left, as each prompt said: 8 down to 1.
      expect(fx.calls.map((c) => /This thread has (\d+) co-worker turn/.exec(c.system)![1])).toEqual(['8', '7', '6', '5', '4', '3', '2', '1'])

      // A person steps in: the thread may take co-worker turns again.
      fx.calls.length = 0
      const runsBefore = rows.length
      await fx.post(fx.bea.id, launch.id, `@${fx.gtm.slug} just the price, please`, root.id)
      await fx.settle()
      expect(fx.calls.length).toBe(THREAD_TURN_BUDGET)
      expect((await fx.runsSince(mark)).length).toBe(runsBefore + THREAD_TURN_BUDGET + 1)
    }, 90_000)

    it('when several turns are over budget at once, the note is posted once', async () => {
      fx.script = (call, n) => (call.agentId === fx.mkt.agentId ? `ping ${n} @${fx.gtm.slug}` : `pong ${n} @${fx.mkt.slug}`)
      const mark = await fx.mark()
      const launch = await fx.channel(fx.olga.id, 'launch-twice')
      const root = await fx.post(fx.bea.id, launch.id, `@${fx.mkt.slug} kick off the launch`)
      await fx.settle()
      expect(fx.calls).toHaveLength(THREAD_TURN_BUDGET)
      // Two more turns queued in the spent thread at once (both co-workers, by processes that heard
      // its last message): each is over the budget; the thread already carries the note.
      const lastMessage = (await fx.asPerson<{ replies: Array<{ id: string; createdAt: string }> }>(fx.olga.id, 'messages.thread', { message_id: root.id })).replies.at(-1)!
      for (const coworker of [fx.mkt, fx.gtm]) {
        await fx.enqueue({
          coworkerUserId: coworker.id,
          conversationId: launch.id,
          threadRootId: root.id,
          triggerMessageId: lastMessage.id,
          requestedByUserId: fx.bea.id,
          triggeredAt: new Date(),
        })
      }
      await fx.handle.turns.resume()
      await fx.settle()

      expect(fx.calls).toHaveLength(THREAD_TURN_BUDGET)
      const rows = await fx.runsSince(mark)
      expect(rows.map((r) => [r.status, r.stopReason])).toEqual([
        ...Array.from({ length: THREAD_TURN_BUDGET }, () => ['done', null]),
        ['stopped', 'thread_budget'],
        ['stopped', 'thread_budget'],
        ['stopped', 'thread_budget'],
      ])
      const notes = (await fx.thread(root.id)).filter((m) => m.body.includes('AI co-worker turns in a row without a person'))
      expect(notes).toHaveLength(1)
    }, 90_000)
  })

  describe('a turn that cannot answer says so and is not retried', () => {
    it('the daily cap refuses: stopped (daily_cap), a note with the cap, @accountable human', async () => {
      fx.script = () => {
        throw new KernelError('budget_exceeded', `agent ${fx.mkt.agentId} reached its daily spend cap (5.01 >= 5 USD today, UTC)`)
      }
      const mark = await fx.mark()
      const general = await fx.channel(fx.olga.id, 'general-cap')
      const message = await fx.post(fx.bea.id, general.id, `@${fx.mkt.slug} one more thing`)
      await fx.settle()
      expect(fx.calls).toHaveLength(1)
      expect(await fx.runsSince(mark)).toEqual([expect.objectContaining({ status: 'stopped', stopReason: 'daily_cap', error: expect.stringContaining('daily spend cap') })])
      expect((await fx.thread(message.id)).at(-1)).toEqual({
        authorId: fx.mkt.id,
        body: `I've reached my daily AI budget ($5.00), so I can't answer this today. @${fx.olga.handle}, raise my cap or pick this up tomorrow.`,
      })
    })

    it('a model failure: failed (model_error) with the error, a note, the cost so far on the run', async () => {
      fx.script = () => {
        throw new Error('gateway: upstream 502 from the provider')
      }
      fx.costs.set(fx.gtm.id, 0.0004)
      const mark = await fx.mark()
      const general = await fx.channel(fx.olga.id, 'general-502')
      const message = await fx.post(fx.bea.id, general.id, `@${fx.gtm.slug} price it`)
      await fx.settle()
      expect(fx.calls).toHaveLength(1)
      expect(await fx.runsSince(mark)).toEqual([
        expect.objectContaining({ status: 'failed', stopReason: 'model_error', error: 'gateway: upstream 502 from the provider', costUsd: 0.0004 }),
      ])
      const note = (await fx.thread(message.id)).at(-1)!
      expect(note.authorId).toBe(fx.gtm.id)
      expect(note.body).toContain('my model call failed (gateway: upstream 502 from the provider)')
      expect(note.body).toContain(`@${fx.olga.handle}`)
      expect(note.body).toContain("I won't retry")
    })

    it('on eigenInference the note names neither the model nor the provider (wish 60bd7be2)', async () => {
      fx.script = () => {
        throw new Error('upstream 502 from api.opper.ai for mistral/deepseek-v4-1-flash-1017')
      }
      fx.aiSource = 'eigeninference'
      const general = await fx.channel(fx.olga.id, 'general-ei')
      const message = await fx.post(fx.bea.id, general.id, `@${fx.gtm.slug} price it`)
      await fx.settle()
      const note = (await fx.thread(message.id)).at(-1)!
      expect(note.body).toContain('my model call failed (upstream 502 from eigenInference for eigenInference)')
      // The co-workers' own names carry the tag only; nothing else may name the model or the provider.
      expect(note.body).not.toMatch(/opper|deepseek|mistral/i)
    })

    it('an empty answer is a model failure too, never an empty post', async () => {
      fx.script = () => '   '
      const mark = await fx.mark()
      const general = await fx.channel(fx.olga.id, 'general-empty')
      const message = await fx.post(fx.bea.id, general.id, `@${fx.gtm.slug} hello`)
      await fx.settle()
      expect(await fx.runsSince(mark)).toEqual([expect.objectContaining({ status: 'failed', stopReason: 'model_error', error: 'the model answered with no text' })])
      expect((await fx.thread(message.id)).map((m) => m.authorId)).toEqual([fx.bea.id, fx.gtm.id])
    })

    it('an empty reply with a cause: the note says why and what to change (wish c37fcfe6)', async () => {
      const { EmptyReplyError, emptyReplySentence } = await import('$lib/server/llm/empty-reply')
      fx.script = () => {
        throw new EmptyReplyError('tool_loop_limit')
      }
      const general = await fx.channel(fx.olga.id, 'general-loop')
      const message = await fx.post(fx.bea.id, general.id, `@${fx.gtm.slug} price it`)
      await fx.settle()
      const note = (await fx.thread(message.id)).at(-1)!
      expect(note.body).toContain(emptyReplySentence('tool_loop_limit').slice(0, 60))
      expect(note.body).not.toContain('did not produce a response')
    })

    it('a turn whose process died is recovered as interrupted (with a note); the turn behind it runs', async () => {
      fx.script = (call) => `answer to ${lastLine(call.input)}`
      const mark = await fx.mark()
      const general = await fx.channel(fx.olga.id, 'general-lost')
      const root = await fx.post(fx.bea.id, general.id, 'kick-off')
      // A process took Marketing's turn on the kick-off an hour ago and died (no heartbeat since).
      const longAgo = new Date(new Date(root.createdAt).getTime() - 3_600_000)
      await fx.enqueue({
        coworkerUserId: fx.mkt.id,
        conversationId: general.id,
        threadRootId: root.id,
        triggerMessageId: root.id,
        requestedByUserId: fx.bea.id,
        triggeredAt: new Date(root.createdAt),
        status: 'running',
        startedAt: longAgo,
        heartbeatAt: longAgo,
      })
      await fx.post(fx.carl.id, general.id, `@${fx.mkt.slug} and now?`, root.id)
      await fx.settle()
      expect((await fx.runsSince(mark)).map((r) => [r.status, r.stopReason])).toEqual([
        ['failed', 'interrupted'],
        ['done', null],
      ])
      const thread = await fx.thread(root.id)
      expect(thread.map((m) => m.authorId)).toEqual([fx.bea.id, fx.carl.id, fx.mkt.id, fx.mkt.id])
      expect(thread[2]!.body).toContain('My turn here was interrupted')
      expect(thread[3]!.body).toBe(`answer to @${fx.mkt.slug} and now?`)
    })

    it('resume() after a restart runs the turns queued before it', async () => {
      fx.script = () => 'late but here'
      const general = await fx.channel(fx.olga.id, 'general-resume')
      // No mention: no listener queues it; the run below is what a process queued before it stopped.
      const message = await fx.post(fx.bea.id, general.id, 'are you there?')
      await fx.enqueue({
        coworkerUserId: fx.mkt.id,
        conversationId: general.id,
        threadRootId: message.id,
        triggerMessageId: message.id,
        requestedByUserId: fx.bea.id,
        triggeredAt: new Date(message.createdAt),
      })
      await fx.handle.reload()
      await fx.handle.turns.resume()
      await fx.settle()
      expect((await fx.thread(message.id)).at(-1)).toEqual({ authorId: fx.mkt.id, body: 'late but here' })
    })

    it('switched off between queue and claim: stopped (unavailable), nothing posted', async () => {
      fx.script = () => 'should not be posted'
      const mark = await fx.mark()
      const general = await fx.channel(fx.olga.id, 'general-off')
      const message = await fx.post(fx.bea.id, general.id, 'hi Marketing')
      await fx.enqueue({
        coworkerUserId: fx.mkt.id,
        conversationId: general.id,
        threadRootId: message.id,
        triggerMessageId: message.id,
        requestedByUserId: fx.bea.id,
        triggeredAt: new Date(message.createdAt),
      })
      await fx.asPerson(fx.admin.id, 'coworkers.disable', { user_id: fx.mkt.id })
      try {
        await fx.handle.turns.resume()
        await fx.settle()
        expect(await fx.runsSince(mark)).toEqual([expect.objectContaining({ status: 'stopped', stopReason: 'unavailable' })])
        expect(fx.calls).toEqual([])
        expect(await fx.thread(message.id)).toHaveLength(1)
      } finally {
        await fx.asPerson(fx.admin.id, 'coworkers.enable', { user_id: fx.mkt.id })
      }
    })
  })

  describe('what a turn carries', () => {
    it('on eigenInference a stored pick (a Sonnet chosen before) does not run: the turn names no model, so the pool’s chat pick runs', async () => {
      fx.script = () => 'On it.'
      fx.aiSource = 'eigeninference'
      const launch = await fx.channel(fx.olga.id, 'launch-ei')
      await fx.post(fx.bea.id, launch.id, `@${fx.mkt.slug} plan the launch`)
      await fx.settle()
      expect(fx.calls.length).toBeGreaterThan(0)
      expect(fx.calls[0]!.modelId).toBeUndefined()
    })

    it('its own model, its own prompt with the thread, the cost of its trace on the run; agents reloaded each turn', async () => {
      fx.script = (call) => (call.agentId === fx.mkt.agentId ? `Story first. @${fx.gtm.slug} what price?` : `$12 per seat. @${fx.mkt.slug}`)
      // Each run's cost, as the cost log reports it for the run's trace.
      const cost = { [fx.mkt.id]: 0.0031, [fx.gtm.id]: 0.0007 }
      for (const [id, usd] of Object.entries(cost)) fx.costs.set(id, usd)
      const mark = await fx.mark()
      const loadsBefore = fx.loads()
      const launch = await fx.channel(fx.olga.id, 'launch-carries')
      await fx.post(fx.bea.id, launch.id, `@${fx.mkt.slug} plan the launch`)
      await fx.settle()
      // Marketing pulls in GTM, GTM answers Marketing, Marketing pulls in GTM … until the budget.
      const [mkt, gtm] = fx.calls
      expect(mkt!.modelId).toBe('mistralai/mistral-large-4-0')
      expect(gtm!.modelId).toBe('mistralai/mistral-large-4-0')
      expect(mkt!.system).toContain(`You are ${fx.mkt.name} (@${fx.mkt.slug})`)
      expect(gtm!.system).toContain(`You are ${fx.gtm.name} (@${fx.gtm.slug})`)
      expect(gtm!.system).toContain(`${fx.mkt.name} (@${fx.mkt.slug}, AI co-worker):\nStory first. @${fx.gtm.slug} what price?`)
      expect(gtm!.system).toContain('Name: Kindred Labs')
      expect(gtm!.input).toBe(`${fx.mkt.name} (@${fx.mkt.slug}, AI co-worker):\nStory first. @${fx.gtm.slug} what price?`)
      const byCoworker = Object.fromEntries((await fx.runsSince(mark)).filter((r) => r.status === 'done').map((r) => [r.coworkerUserId, r.costUsd]))
      expect(byCoworker).toMatchObject(cost)
      expect(fx.loads() - loadsBefore).toBeGreaterThanOrEqual(fx.calls.length)
    }, 90_000)

    it('mentions all accountable humans in stop notes when a coworker reports to multiple humans', async () => {
      fx.script = () => {
        throw new Error('upstream 503')
      }
      await fx.asPerson(fx.admin.id, 'coworkers.update', { user_id: fx.mkt.id, reports_to_user_ids: [fx.olga.id, fx.bea.id] })
      try {
        await fx.handle.reload()
        const general = await fx.channel(fx.olga.id, 'general-multi')
        const message = await fx.post(fx.carl.id, general.id, `@${fx.mkt.slug} check this`)
        await fx.settle()
        const note = (await fx.thread(message.id)).at(-1)!
        expect(note.body).toContain(`@${fx.olga.handle}`)
        expect(note.body).toContain(`@${fx.bea.handle}`)
        expect(note.body).toContain(`@${fx.olga.handle} @${fx.bea.handle}`)
      } finally {
        await fx.asPerson(fx.admin.id, 'coworkers.update', { user_id: fx.mkt.id, reports_to_user_ids: [fx.olga.id] })
      }
    })
  })

  describe('"is typing…" while a turn runs (Contribute 14aea69d)', () => {
    it('the co-worker shows as writing in the thread while its model answers, and not once the reply is posted', async () => {
      let seen: unknown = null
      fx.script = async () => {
        seen = (await fx.typing()).list()
        return 'on it'
      }
      const launch = await fx.channel(fx.olga.id, 'launch-typing')
      const root = await fx.post(fx.bea.id, launch.id, `@${fx.mkt.slug} draft the post`)
      await fx.settle()
      expect(seen).toEqual([{ conversationId: launch.id, typists: [{ userId: fx.mkt.id, threadRootId: root.id }] }])
      expect((await fx.typing()).list()).toEqual([])
      expect((await fx.thread(root.id)).at(-1)).toEqual({ authorId: fx.mkt.id, body: 'on it' })
    })

    it('a failed model call ends the typing too', async () => {
      fx.script = () => {
        throw new Error('provider down')
      }
      const mark = await fx.mark()
      const launch = await fx.channel(fx.olga.id, 'launch-typing-fail')
      await fx.post(fx.bea.id, launch.id, `@${fx.mkt.slug} draft the post`)
      await fx.settle()
      expect((await fx.runsSince(mark))[0]).toMatchObject({ status: 'failed', stopReason: 'model_error' })
      expect((await fx.typing()).list()).toEqual([])
      expect((await fx.typing()).busy(fx.mkt.id)).toBe(false)
    })
  })
})
