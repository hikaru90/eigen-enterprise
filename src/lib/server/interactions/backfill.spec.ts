import { describe, expect, it } from 'vitest'
import { provideInteractionsBackfill, providedInteractionsBackfills, runInteractionsBackfill, type BackfillRunStore } from './backfill'
import type { InteractionBackfillRun, InteractionsBackfill } from './types'

function runs(initial: Partial<InteractionBackfillRun> = {}) {
  const run: InteractionBackfillRun = {
    id: 'run-1',
    requestedBy: 'owner',
    memberUserId: null,
    status: 'pending',
    counts: {},
    error: null,
    createdAt: new Date('2026-12-14T09:00:00Z'),
    startedAt: null,
    finishedAt: null,
    ...initial,
  }
  const store: BackfillRunStore = {
    get: async (id) => (id === run.id ? { ...run } : null),
    start: async (id) => {
      if (id !== run.id || run.status !== 'pending') return false
      run.status = 'running'
      return true
    },
    finish: async (_id, outcome) => {
      run.status = outcome.status
      run.counts = outcome.counts
      run.error = outcome.status === 'failed' ? outcome.error : null
    },
  }
  return { run, store }
}

describe('interactions backfill', () => {
  it('runs every backfill with the run’s scope and records the counts per module', async () => {
    const { run, store } = runs({ memberUserId: 'ada' })
    const scopes: Array<string | null> = []
    const email: InteractionsBackfill = async ({ memberUserId }) => {
      scopes.push(memberUserId)
      return { mail: 7 }
    }
    const calendar: InteractionsBackfill = async () => ({ meeting: 2 })
    expect(await runInteractionsBackfill({ runs: store, backfills: async () => [['email', email], ['calendar', calendar]] }, 'run-1')).toEqual({
      email: { mail: 7 },
      calendar: { meeting: 2 },
    })
    expect(scopes).toEqual(['ada'])
    expect(run).toMatchObject({ status: 'done', counts: { email: { mail: 7 }, calendar: { meeting: 2 } }, error: null })
  })

  it('ends a run as failed with what it counted and why, and throws on', async () => {
    const { run, store } = runs()
    const broken: InteractionsBackfill = async () => {
      throw new Error('mailbox store down')
    }
    await expect(
      runInteractionsBackfill({ runs: store, backfills: async () => [['email', async () => ({ mail: 3 })], ['calls', broken]] }, 'run-1'),
    ).rejects.toThrow('mailbox store down')
    expect(run).toMatchObject({ status: 'failed', counts: { email: { mail: 3 } }, error: 'calls: mailbox store down' })
  })

  it('leaves a run that is no longer pending alone, and fails loud on an unknown one', async () => {
    const { store } = runs({ status: 'done', counts: { email: { mail: 1 } } })
    let ran = false
    const counts = await runInteractionsBackfill({ runs: store, backfills: async () => [['email', async () => ((ran = true), { mail: 9 })]] }, 'run-1')
    expect(counts).toEqual({ email: { mail: 1 } })
    expect(ran).toBe(false)
    await expect(runInteractionsBackfill({ runs: store, backfills: async () => [] }, 'nope')).rejects.toThrow(/does not exist/)
  })

  it('a module provides its backfill once and takes it back', () => {
    const backfill: InteractionsBackfill = async () => ({ meeting: 0 })
    const undo = provideInteractionsBackfill('calendar-spec', backfill)
    expect(() => provideInteractionsBackfill('calendar-spec', backfill)).toThrow(/already provides/)
    expect(providedInteractionsBackfills()).toContainEqual(['calendar-spec', backfill])
    undo()
    expect(providedInteractionsBackfills().map(([id]) => id)).not.toContain('calendar-spec')
  })
})
