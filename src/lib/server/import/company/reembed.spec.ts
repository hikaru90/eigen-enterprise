import { describe, expect, it } from 'vitest'
import { parseReembedPayload, planReembedJobs, reembedRows, REEMBED_TASK, type ReembedPorts, type ReembedRow } from './reembed'

describe('planReembedJobs', () => {
  it('queues thoughts before temporal events, one payer per job, batched', () => {
    const queued = new Map<string, Record<string, unknown>[]>([
      ['temporal_event', [{ id: 'te1', user_id: 'ada' }]],
      ['thought', [{ id: 't1', user_id: 'ada' }, { id: 't2', user_id: 'bob' }, { id: 't3', user_id: 'ada' }]],
      ['brain_entity', [{ id: 'e1' }, { id: 'e2' }]],
      ['canonical_entity', [{ id: 'c1', user_id: 'bob' }]],
    ])
    expect(planReembedJobs('imp', queued, 'owner', 1).map((j) => [j.table, j.payer, j.ids])).toEqual([
      ['thought', 'ada', ['t1']],
      ['thought', 'ada', ['t3']],
      ['thought', 'bob', ['t2']],
      ['canonical_entity', 'bob', ['c1']],
      ['temporal_event', 'ada', ['te1']],
      ['brain_entity', 'owner', ['e1']],
      ['brain_entity', 'owner', ['e2']],
    ])
    expect(planReembedJobs('imp', queued, 'owner').find((j) => j.table === 'thought' && j.payer === 'ada')!.ids).toEqual(['t1', 't3'])
  })

  it('refuses a table with no path that embeds it again, rows without id or owner, and brain entities without a company owner', () => {
    expect(() => planReembedJobs('imp', new Map([['crm_note', [{ id: 'n1' }]]]), 'o')).toThrow(/crm_note/)
    expect(() => planReembedJobs('imp', new Map([['thought', [{ user_id: 'a' }]]]), 'o')).toThrow(/no id/)
    expect(() => planReembedJobs('imp', new Map([['thought', [{ id: 't1' }]]]), 'o')).toThrow(/no owner/)
    expect(() => planReembedJobs('imp', new Map([['brain_entity', [{ id: 'e1' }]]]), null)).toThrow(/no owner/)
  })

  it('nothing queued, no jobs', () => {
    expect(planReembedJobs('imp', new Map(), null)).toEqual([])
  })
})

describe('parseReembedPayload', () => {
  it('takes a well-formed payload and refuses anything else', () => {
    expect(parseReembedPayload({ importId: 'i', table: 'thought', ids: ['a'] })).toEqual({ importId: 'i', table: 'thought', ids: ['a'] })
    expect(() => parseReembedPayload({ importId: 'i', table: 'brain_content', ids: ['a'] })).toThrow(/unknown table/)
    expect(() => parseReembedPayload({ importId: 'i', table: 'thought', ids: [] })).toThrow(/no ids/)
    expect(() => parseReembedPayload({ table: 'thought', ids: ['a'] })).toThrow(/importId/)
  })
})

function ports(rows: ReembedRow[]) {
  const calls: { texts: string[]; task: string }[] = []
  const written: { id: string; embedding: number[] }[] = []
  const p: ReembedPorts = {
    load: async (_t, ids) => rows.filter((r) => ids.includes(r.id)),
    embed: async (texts, task) => {
      calls.push({ texts, task })
      return texts.map((t) => [t.length])
    },
    write: async (_t, out) => {
      written.push(...out)
      return out.length
    },
  }
  return { p, calls, written }
}

describe('reembedRows', () => {
  it('embeds the rows still without a vector in one batched call, with the task the normal write uses', async () => {
    const { p, calls, written } = ports([
      { id: 't1', text: 'ship it', copy: null },
      { id: 't2', text: 'call Ada', copy: null },
    ])
    expect(await reembedRows({ table: 'thought', ids: ['t1', 't2', 'gone'] }, p)).toBe(2)
    expect(calls).toEqual([{ texts: ['ship it', 'call Ada'], task: REEMBED_TASK.thought }])
    expect(written).toEqual([
      { id: 't1', embedding: [7] },
      { id: 't2', embedding: [8] },
    ])
  })

  it('a temporal event takes its thought’s vector without a model call; one whose thought has none is embedded', async () => {
    const { p, calls, written } = ports([
      { id: 'te1', text: 'ship it', copy: [0.5] },
      { id: 'te2', text: 'call Ada', copy: null },
    ])
    expect(await reembedRows({ table: 'temporal_event', ids: ['te1', 'te2'] }, p)).toBe(2)
    expect(calls).toEqual([{ texts: ['call Ada'], task: 'memory.temporal_embedding' }])
    expect(written).toEqual([
      { id: 'te1', embedding: [0.5] },
      { id: 'te2', embedding: [8] },
    ])
  })

  it('is idempotent: rows that already have their vector are not loaded, so nothing is embedded', async () => {
    const { p, calls } = ports([])
    expect(await reembedRows({ table: 'brain_entity', ids: ['e1'] }, p)).toBe(0)
    expect(calls).toEqual([])
  })

  it('fails loud on a row with no text to embed', async () => {
    const { p } = ports([{ id: 'c1', text: '  ', copy: null }])
    await expect(reembedRows({ table: 'canonical_entity', ids: ['c1'] }, p)).rejects.toThrow(/no text/)
  })
})
