import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { getPort } from '$lib/module-host/ports'
import type { CoworkersTasksPort } from '$lib/ports/coworkers'
import { setUpTurnsFixture, type Script, type TurnsFixture } from './test-fixtures'

/**
 * Co-workers act on their own (plan/phase-ai-coworkers.md C6), over Postgres
 * Messages, the core's assigned tasks and the co-workers' rhythms with the real
 * messages.*, tasks.* and coworkers.* tools and a scripted model:
 * - assignments: tasks.assign to a co-worker queues its turn; it works the
 *   task, answers with a comment and completes it; a person's follow-up
 *   comment queues exactly one more turn;
 * - rhythms: a due slot posts a top-level message, once across two ticks;
 *   an off co-worker posts nothing; a co-worker no longer in the conversation
 *   stops with a visible reason;
 * - every finished or stopped run lands in "Needs you" (accountable human,
 *   and the assigner).
 *
 * The co-workers and Messages modules ship from their own repos (modules.lock.json): their bundles
 * run on the core kernel and the test database (test-fixtures.ts); the turns and the rhythms' tick
 * are the co-workers bundle's own (its start()). The accountable human is Olga; rhythms are set up
 * by an admin. The schedule's clock is the process's (Date faked per test).
 */

const DATABASE_URL = process.env.DATABASE_URL?.trim()

vi.mock('$lib/server/capture/capture-enrich-worker', () => ({ scheduleCaptureEnrichWorker: () => {} }))

// Task notifications go out as web push: every member here has a subscription; what is sent is recorded.
const pushes = vi.hoisted(() => [] as Array<{ userId: string; tag: string | undefined }>)
vi.mock('$lib/server/push/subscription', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/server/push/subscription')>()),
  listPushSubscriptionsForUser: async () => [{ endpoint: 'https://push.invalid/spec', keys: { p256dh: 'x', auth: 'y' } }],
}))
vi.mock('$lib/server/push/send', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/server/push/send')>()),
  sendPushToUser: async (userId: string, payload: { tag?: string }) => {
    pushes.push({ userId, tag: payload.tag })
  },
}))

describe.skipIf(!DATABASE_URL)('co-workers at work', () => {
  let fx: TurnsFixture

  beforeAll(async () => {
    fx = await setUpTurnsFixture({ rhythms: true })
  }, 180_000)

  afterEach(async () => {
    vi.useRealTimers()
    await fx.settle()
    fx.calls.length = 0
  })

  afterAll(async () => {
    await fx?.tearDown()
  })

  const assign = (by: string, input: Record<string, unknown>) => fx.asPerson<{ id: string }>(by, 'tasks.assign', input)
  const task = async (viewerId: string, taskId: string) => {
    const [{ assignedTaskDeps }, { getTask }] = await Promise.all([import('$lib/server/memory/assigned-tasks/live'), import('$lib/server/memory/assigned-tasks/service')])
    return getTask(await assignedTaskDeps(), viewerId, taskId)
  }
  const sorted = (xs: string[]) => [...xs].sort()

  describe('assignments: a task given to a co-worker', () => {
    it('queues its turn; it works the task as itself, answers with a comment and completes it; the result reaches Needs you', async () => {
      fx.script = async (call) => {
        expect(call.agentId).toBe(fx.mkt.agentId)
        const taskId = /Task id: (\S+)/.exec(call.system)![1]!
        await fx.asCoworker(fx.mkt.id, 'tasks.complete', { task_id: taskId })
        return 'Draft: "Calm software, now for teams." Done.'
      }
      const mark = await fx.mark()
      pushes.length = 0
      const t = await assign(fx.bea.id, { assignee_id: fx.mkt.id, title: 'Draft the launch email', context: 'For the December list.' })
      const rows = await fx.settle()

      expect(fx.calls).toHaveLength(1)
      expect(fx.calls[0]!.sessionId).toBe(`coworker:${fx.mkt.id}:task:${t.id}`)
      expect(fx.calls[0]!.system).toContain('# The task assigned to you\nTitle: Draft the launch email')
      expect(fx.calls[0]!.system).toContain('What they told you:\nFor the December list.')
      expect(fx.calls[0]!.system).toContain(`${fx.bea.name} (@${fx.bea.handle}, person) assigned you the task above.`)
      expect(fx.calls[0]!.requestedBy).toBe(fx.bea.id)

      expect(await task(fx.bea.id, t.id)).toMatchObject({ status: 'done', comments: [{ author: { id: fx.mkt.id }, body: expect.stringContaining('Calm software') }] })
      // The assigner hears about the completion and the comment (push); the co-worker got no push.
      expect(pushes.filter((p) => p.tag === `assigned-task-${t.id}`).map((p) => p.userId)).toEqual([fx.bea.id, fx.bea.id])

      const mine = rows.filter((r) => !mark.has(r.id))
      expect(mine).toEqual([expect.objectContaining({ triggerKind: 'assignment', taskId: t.id, triggerKey: `task:${t.id}`, status: 'done', conversationId: null })])
      // Needs you: the accountable human (Olga) and the assigner.
      expect(sorted((await fx.notices([mine[0]!.id])).map((n) => n.userId))).toEqual(sorted([fx.bea.id, fx.olga.id]))
    })

    it("blocked: it comments what it needs and leaves the task open; the assigner's answer queues exactly one more turn", async () => {
      fx.script = async (call, n) => {
        if (n === 1) return `Blocked: which price do we announce? @${fx.bea.handle}`
        const taskId = /Task id: (\S+)/.exec(call.system)![1]!
        await fx.asCoworker(fx.mkt.id, 'tasks.complete', { task_id: taskId })
        return 'Done, with $12 per seat.'
      }
      const mark = await fx.mark()
      const t = await assign(fx.bea.id, { assignee_id: fx.mkt.id, title: 'Draft the launch email' })
      await fx.settle()
      expect(await task(fx.bea.id, t.id)).toMatchObject({ status: 'open', comments: [{ body: `Blocked: which price do we announce? @${fx.bea.handle}` }] })

      const answered = await fx.asPerson<{ comments: { id: string }[] }>(fx.bea.id, 'tasks.comment', { task_id: t.id, body: '$12 per seat.' })
      await fx.settle()
      expect(fx.calls).toHaveLength(2)
      expect(fx.calls[1]!.sessionId).toBe(fx.calls[0]!.sessionId)
      expect(fx.calls[1]!.system).toContain(`${fx.bea.name} (@${fx.bea.handle}, person) commented on the task:\n$12 per seat.`)
      expect(fx.calls[1]!.system).toContain('Blocked: which price do we announce?')
      expect(await task(fx.bea.id, t.id)).toMatchObject({ status: 'done' })

      // Idempotent per comment: hearing the same comment again (another process, a redelivery) queues nothing.
      const port = await getPort<CoworkersTasksPort>('coworkers.tasks')
      await port.work({ kind: 'commented', taskId: t.id, coworkerId: fx.mkt.id, byUserId: fx.bea.id, commentId: answered.comments.at(-1)!.id, at: new Date() } as never)
      await fx.settle()
      expect(fx.calls).toHaveLength(2)
      expect((await fx.runsSince(mark)).map((r) => [r.triggerKey, r.status])).toEqual([
        [`task:${t.id}`, 'done'],
        [`task-comment:${answered.comments.at(-1)!.id}`, 'done'],
      ])
    })

    it('a switched-off co-worker stops visibly: unavailable, with a notice; nothing runs', async () => {
      fx.script = () => 'never'
      const mark = await fx.mark()
      await fx.asPerson(fx.admin.id, 'coworkers.disable', { user_id: fx.mkt.id })
      try {
        await assign(fx.bea.id, { assignee_id: fx.mkt.id, title: 'Draft the launch email' })
        await fx.settle()
        expect(fx.calls).toHaveLength(0)
        const [run] = await fx.runsSince(mark)
        expect(run).toMatchObject({ status: 'stopped', stopReason: 'unavailable' })
        expect(sorted((await fx.notices([run!.id])).map((n) => n.userId))).toEqual(sorted([fx.bea.id, fx.olga.id]))
      } finally {
        await fx.asPerson(fx.admin.id, 'coworkers.enable', { user_id: fx.mkt.id })
      }
    })

    it('a model failure is a comment on the task @mentioning the accountable human, and a failed run', async () => {
      fx.script = () => {
        throw new Error('upstream 502')
      }
      const mark = await fx.mark()
      const t = await assign(fx.bea.id, { assignee_id: fx.mkt.id, title: 'Draft the launch email' })
      await fx.settle()
      const seen = await task(fx.bea.id, t.id)
      expect(seen.status).toBe('open')
      expect(seen.comments[0]!.body).toContain(`I couldn't answer this: my model call failed (upstream 502). @${fx.olga.handle}`)
      expect((await fx.runsSince(mark))[0]).toMatchObject({ status: 'failed', stopReason: 'model_error' })
    })

    it('sends Needs you notices and stop notes to all accountable humans when a coworker reports to multiple managers', async () => {
      fx.script = () => {
        throw new Error('upstream 502')
      }
      await fx.asPerson(fx.admin.id, 'coworkers.update', { user_id: fx.mkt.id, reports_to_user_ids: [fx.olga.id, fx.bea.id] })
      try {
        await fx.handle.reload()
        const mark = await fx.mark()
        const t = await assign(fx.carl.id, { assignee_id: fx.mkt.id, title: 'Multi-manager check' })
        await fx.settle()
        const seen = await task(fx.carl.id, t.id)
        expect(seen.comments[0]!.body).toContain(`@${fx.olga.handle} @${fx.bea.handle}`)
        const [run] = await fx.runsSince(mark)
        expect(sorted((await fx.notices([run!.id])).map((n) => n.userId))).toEqual(sorted([fx.bea.id, fx.carl.id, fx.olga.id]))
      } finally {
        await fx.asPerson(fx.admin.id, 'coworkers.update', { user_id: fx.mkt.id, reports_to_user_ids: [fx.olga.id] })
      }
    })
  })

  describe('rhythms: scheduled check-ins', () => {
    // Monday 2026-11-23, 08:00 UTC = 09:00 Europe/Berlin (CET).
    const slot = new Date('2026-11-23T08:00:00Z')
    const at = (d: Date) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(d)
    }
    const lastSlotAt = async (rhythmId: string) => {
      const [r] = await fx.sql`select last_slot_at from mod_coworkers.coworker_rhythm where id = ${rhythmId}`
      return r!.last_slot_at as Date | null
    }
    type Rhythm = { id: string; nextAt: string | null }
    const created: string[] = []
    const createRhythm = async (by: string, input: Record<string, unknown>) => {
      const r = await fx.asPerson<Rhythm>(by, 'coworkers.rhythm_create', input)
      created.push(r.id)
      return r
    }
    // Each test's rhythms go with it: a later test's tick sees only its own.
    afterEach(async () => {
      vi.useRealTimers()
      for (const id of created.splice(0)) {
        const [left] = await fx.sql`select 1 from mod_coworkers.coworker_rhythm where id = ${id}`
        if (left) await fx.asPerson(fx.admin.id, 'coworkers.rhythm_delete', { rhythm_id: id })
      }
    })

    async function withRhythm(script: Script = () => 'Standup: launch email drafted; pricing next; no blockers.', coworker = fx.mkt) {
      fx.script = script
      const marketing = await fx.channel(fx.olga.id, 'marketing')
      at(new Date('2026-11-22T12:00:00Z'))
      const rhythm = await createRhythm(fx.admin.id, {
        user_id: coworker.id,
        weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
        time: '09:00',
        time_zone: 'Europe/Berlin',
        instruction: 'Post the marketing standup: yesterday, today, blockers.',
        conversation_id: marketing.id,
      })
      vi.useRealTimers()
      return { rhythm, marketing, mark: await fx.mark() }
    }
    const rhythmRuns = async (rhythmId: string) => (await fx.runs()).filter((r) => r.rhythmId === rhythmId)

    it('at the due slot it posts a top-level message, exactly once across two processes; the accountable human gets the result', async () => {
      const { rhythm, marketing } = await withRhythm()
      expect(rhythm.nextAt).toBe(slot.toISOString())
      at(new Date(slot.getTime() - 60_000))
      await fx.tick()
      expect(await rhythmRuns(rhythm.id)).toEqual([])

      at(new Date(slot.getTime() + 30_000))
      // Two app processes tick at once: one takes the slot.
      await Promise.all([fx.tick(), fx.tick()])
      expect(await rhythmRuns(rhythm.id)).toHaveLength(1)
      await fx.settle()

      expect(fx.calls).toHaveLength(1)
      expect(fx.calls[0]!.system).toContain(
        `It is time for your scheduled check-in, which ${fx.admin.name} (@${fx.admin.handle}, person) set up:\nPost the marketing standup`,
      )
      expect(fx.calls[0]!.system).toContain(`posted for you as a new message in #${marketing.name}`)
      const messages = await fx.topLevel(marketing.id)
      expect(messages.map((m) => [m.authorId, m.parentId, m.body])).toEqual([[fx.mkt.id, null, 'Standup: launch email drafted; pricing next; no blockers.']])
      const runs = await rhythmRuns(rhythm.id)
      expect(runs).toEqual([
        expect.objectContaining({
          triggerKind: 'rhythm',
          rhythmId: rhythm.id,
          status: 'done',
          conversationId: marketing.id,
          threadRootId: messages[0]!.id,
          triggerKey: `rhythm:${rhythm.id}:${slot.toISOString()}`,
          triggeredAt: slot,
        }),
      ])
      expect((await fx.notices([runs[0]!.id])).map((n) => n.userId)).toEqual([fx.olga.id])

      // The same slot is never posted twice; the next is Tuesday's.
      await fx.tick()
      expect(await rhythmRuns(rhythm.id)).toHaveLength(1)
      expect(await lastSlotAt(rhythm.id)).toEqual(slot)
    })

    it('missed slots are not replayed: after downtime only the latest due slot posts', async () => {
      const { rhythm } = await withRhythm()
      at(new Date('2026-11-26T08:10:00Z'))
      await fx.tick()
      await fx.settle()
      expect((await rhythmRuns(rhythm.id)).map((r) => r.triggeredAt.toISOString())).toEqual(['2026-11-26T08:00:00.000Z'])
      expect(fx.calls).toHaveLength(1)
    })

    it('a switched-off or removed co-worker takes no turn: the slot passes without a run', async () => {
      // Its own co-worker: this one is removed for good.
      const writer = await fx.addCoworker('marketing-manager', 'Writer')
      const { rhythm } = await withRhythm(undefined, writer)
      vi.useRealTimers()
      await fx.asPerson(fx.admin.id, 'coworkers.disable', { user_id: writer.id })
      at(new Date(slot.getTime() + 30_000))
      await fx.tick()
      expect(await rhythmRuns(rhythm.id)).toEqual([])
      vi.useRealTimers()
      await fx.asPerson(fx.admin.id, 'coworkers.enable', { user_id: writer.id })
      await fx.asPerson(fx.admin.id, 'coworkers.remove', { user_id: writer.id })
      at(new Date('2026-11-24T08:00:30Z'))
      await fx.tick()
      expect(await rhythmRuns(rhythm.id)).toEqual([])
      vi.useRealTimers()
      await fx.settle()
      expect(await rhythmRuns(rhythm.id)).toEqual([])
      expect(fx.calls).toHaveLength(0)
      expect(await lastSlotAt(rhythm.id)).toEqual(new Date('2026-11-24T08:00:00Z'))
    })

    it('a switched-off rhythm runs no slot', async () => {
      const { rhythm } = await withRhythm()
      await fx.asPerson(fx.admin.id, 'coworkers.rhythm_update', { rhythm_id: rhythm.id, enabled: false })
      at(new Date(slot.getTime() + 30_000))
      await fx.tick()
      expect(await rhythmRuns(rhythm.id)).toEqual([])
    })

    it('a co-worker no longer in the conversation stops with not_member: no post, a visible reason, a notice', async () => {
      fx.script = () => 'never posted'
      const team = await fx.channel(fx.olga.id, 'team', { private: true, userIds: [fx.mkt.id] })
      at(new Date('2026-11-22T12:00:00Z'))
      const rhythm = await createRhythm(fx.admin.id, {
        user_id: fx.mkt.id,
        weekdays: ['MO'],
        time: '09:00',
        time_zone: 'Europe/Berlin',
        instruction: 'Post the team update.',
        conversation_id: team.id,
      })
      // It leaves the private channel (its grant on the channel goes, in the core's access store).
      const removed = await fx.sql`
        delete from access_grant where resource_type = 'channel' and resource_id = ${team.id} and subject_kind = 'user' and subject_user_id = ${fx.mkt.id} returning 1`
      expect(removed).toHaveLength(1)
      at(new Date(slot.getTime() + 30_000))
      await fx.tick()
      expect(await rhythmRuns(rhythm.id)).toHaveLength(1)
      await fx.settle()
      expect(fx.calls).toHaveLength(0)
      const [run] = await rhythmRuns(rhythm.id)
      expect(run).toMatchObject({ status: 'stopped', stopReason: 'not_member', error: expect.stringContaining('not a member') })
      expect((await fx.notices([run!.id])).map((n) => n.userId)).toEqual([fx.olga.id])
      expect(await fx.topLevel(team.id)).toEqual([])
    })

    it('is refused at create time when the co-worker is not a member of the conversation', async () => {
      const secret = await fx.channel(fx.olga.id, 'secret', { private: true })
      await expect(
        createRhythm(fx.admin.id, { user_id: fx.mkt.id, weekdays: ['MO'], time: '09:00', time_zone: 'Europe/Berlin', instruction: 'x', conversation_id: secret.id }),
      ).rejects.toMatchObject({ code: 'not_member' })
    })

    it('run now posts outside the schedule and leaves it untouched; replies to the post are a thread like any other', async () => {
      const { rhythm, marketing } = await withRhythm((_call, n) => (n === 1 ? 'Standup now.' : 'Thanks, noted.'))
      const { run } = await fx.asPerson<{ run: { id: string } }>(fx.admin.id, 'coworkers.rhythm_run_now', { rhythm_id: rhythm.id })
      await fx.settle()
      const [row] = (await fx.runs()).filter((r) => r.id === run.id)
      expect(row!.triggerKey).toMatch(new RegExp(`^rhythm:${rhythm.id}:now:`))
      expect(await lastSlotAt(rhythm.id)).toEqual(new Date('2026-11-22T12:00:00Z'))
      const post = (await fx.topLevel(marketing.id))[0]!
      expect(post).toMatchObject({ authorId: fx.mkt.id, body: 'Standup now.' })
      // A person answers in the post's thread with an @mention: an ordinary thread turn (C3).
      await fx.post(fx.bea.id, marketing.id, `@${fx.mkt.slug} what about pricing?`, post.id)
      await fx.settle()
      expect(fx.calls.map((c) => c.sessionId)).toEqual([`coworker:${fx.mkt.id}:run:${run.id}`, `coworker:${fx.mkt.id}:${marketing.id}:${post.id}`])
    })

    it('only the owner or an admin manages rhythms; the schedule is validated', async () => {
      const { marketing } = await withRhythm()
      const base = { user_id: fx.mkt.id, weekdays: ['MO'], time: '09:00', time_zone: 'Europe/Berlin', instruction: 'x', conversation_id: marketing.id }
      // A member, and a co-worker, are refused: the registry stops them at the tool's roles (owner and admins).
      await expect(createRhythm(fx.bea.id, base)).rejects.toMatchObject({ code: 'permission_denied' })
      await expect(fx.asCoworker(fx.gtm.id, 'coworkers.rhythm_create', base)).rejects.toMatchObject({ code: 'permission_denied' })
      await expect(createRhythm(fx.admin.id, { ...base, weekdays: ['XX'] })).rejects.toMatchObject({ code: 'invalid_input' })
      await expect(createRhythm(fx.admin.id, { ...base, time: '25:00' })).rejects.toMatchObject({ code: 'invalid_input' })
      await expect(createRhythm(fx.admin.id, { ...base, time_zone: 'Mars/Olympus' })).rejects.toMatchObject({ code: 'invalid_input' })
      await expect(createRhythm(fx.admin.id, { ...base, instruction: '   ' })).rejects.toMatchObject({ code: 'invalid_input' })
    })
  })

  describe('the rhythm schedule reuses the reminders’ weekly math (DST-safe)', () => {
    it('09:00 Europe/Berlin is 08:00 UTC in winter and 07:00 UTC in summer', async () => {
      fx.script = () => 'ok'
      const marketing = await fx.channel(fx.olga.id, 'marketing-dst')
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-03-27T12:00:00Z'))
      const r = await fx.asPerson<{ id: string; nextAt: string }>(fx.admin.id, 'coworkers.rhythm_create', {
        user_id: fx.mkt.id,
        weekdays: ['MO'],
        time: '09:00',
        time_zone: 'Europe/Berlin',
        instruction: 'x',
        conversation_id: marketing.id,
      })
      // The clocks go forward on Sunday 2026-03-29: Monday's 09:00 is 07:00 UTC.
      expect(r.nextAt).toBe('2026-03-30T07:00:00.000Z')
      vi.setSystemTime(new Date('2026-03-30T07:00:00Z'))
      await fx.tick()
      expect((await fx.runs()).filter((x) => x.rhythmId === r.id).map((x) => x.triggeredAt.toISOString())).toEqual(['2026-03-30T07:00:00.000Z'])
      await fx.settle()
    })
  })

  describe('task chains: a co-worker hands work to another co-worker (delegation.ts)', () => {
    it('records the chain on the hand-off and refuses handing it back (a loop) before any task exists', async () => {
      const refusals: string[] = []
      fx.script = async (call) => {
        if (call.agentId === fx.mkt.agentId) {
          // Marketing, working Bea's task, hands a piece to GTM.
          await fx.asCoworker(fx.mkt.id, 'tasks.assign', { assignee_id: fx.gtm.id, title: `Pick the launch channels ${fx.tag}` })
          return 'Asked GTM for the channels.'
        }
        // GTM tries to hand it straight back to Marketing: refused as its tool error, no task.
        try {
          await fx.asCoworker(fx.gtm.id, 'tasks.assign', { assignee_id: fx.mkt.id, title: `You pick them ${fx.tag}` })
        } catch (err) {
          refusals.push((err as Error).message)
        }
        return 'Email and LinkedIn.'
      }
      const mark = await fx.mark()
      await assign(fx.bea.id, { assignee_id: fx.mkt.id, title: `Plan the launch ${fx.tag}` })
      await fx.settle()

      expect((await fx.runsSince(mark)).map((r) => [r.coworkerUserId, r.delegationChain])).toEqual([
        [fx.mkt.id, []],
        [fx.gtm.id, [fx.mkt.id]],
      ])
      expect(refusals).toHaveLength(1)
      expect(refusals[0]).toMatch(/loop/)
      // The refused hand-off wrote nothing: two tasks (Bea → Marketing, Marketing → GTM), no third.
      const tasks = await fx.sql`select title from assigned_tasks where title like ${`%${fx.tag}`}`
      expect(tasks.map((t) => t.title).sort()).toEqual([`Pick the launch channels ${fx.tag}`, `Plan the launch ${fx.tag}`])
    })
  })
})
