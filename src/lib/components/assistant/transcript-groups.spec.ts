import type { NucleusChatEntry } from './nucleus-chat'
import { describe, expect, it } from 'vitest'
import { toolGroupSummary, transcriptGroups } from './transcript-groups'

const tool = (
  key: string,
  name: string,
  status: 'running' | 'done' | 'failed' | null = 'done',
  correctable?: boolean,
) =>
  ({
    key,
    role: 'tool_preview',
    tool: name,
    inputSummary: null,
    stepId: key,
    status,
    resultSummary: null,
    ...(correctable ? { correctable } : {}),
  }) as NucleusChatEntry
const text = (key: string, role: 'user' | 'assistant' = 'assistant') =>
  ({ key, role, content: key }) as NucleusChatEntry

describe('transcriptGroups (wish 9a507e8b: tool calls fold into one quiet line)', () => {
  it('folds each run of consecutive tool steps into one group; everything else stays as it is', () => {
    const groups = transcriptGroups([
      text('u1', 'user'),
      tool('t1', 'drive.list'),
      tool('t2', 'drive.read'),
      text('a1'),
      tool('t3', 'email.send_mail'),
    ])
    expect(
      groups.map((g) =>
        g.kind === 'tools' ? `tools:${g.steps.map((s) => s.key).join(',')}` : g.entry.key,
      ),
    ).toEqual(['u1', 'tools:t1,t2', 'a1', 'tools:t3'])
    // A stable key (its first step), so an open group stays open while steps arrive.
    expect(groups[1]).toMatchObject({ kind: 'tools', key: 'tools-t1' })
  })

  it('summarises a group: how many, which tools, running or failed', () => {
    expect(toolGroupSummary([tool('a', 'drive.list'), tool('b', 'drive.read')])).toEqual({
      count: 2,
      running: false,
      failed: 0,
      last: 'drive.read',
    })
    expect(
      toolGroupSummary([tool('a', 'drive.list', 'failed'), tool('b', 'drive.read', 'running')]),
    ).toEqual({
      count: 2,
      running: true,
      failed: 1,
      last: 'drive.read',
    })
  })
})

describe('withRetriedSteps: a call mistake the agent went past reads as retried, not failed', () => {
  const statuses = (entries: NucleusChatEntry[]) =>
    transcriptGroups(entries).flatMap((g) => (g.kind === 'tools' ? g.steps.map((s) => `${s.key}:${s.status}`) : []))

  it('a correctable failure followed by another step in the turn is retried (also across reasoning)', () => {
    expect(
      statuses([
        text('u1', 'user'),
        tool('t1', 'ee', 'failed', true),
        tool('t2', 'drive.list', 'failed', true),
        { key: 'r1', role: 'reasoning', content: 'r' } as NucleusChatEntry,
        tool('t3', 'drive.list'),
      ]),
    ).toEqual(['t1:retried', 't2:retried', 't3:done'])
  })

  it('a real failure stays failed; a correctable one that ended the turn stays failed', () => {
    expect(
      statuses([
        text('u1', 'user'),
        tool('t1', 'ee', 'failed'),
        tool('t2', 'drive.list', 'failed', true),
        text('a1'),
        text('u2', 'user'),
        tool('t3', 'drive.read'),
      ]),
    ).toEqual(['t1:failed', 't2:failed', 't3:done'])
  })

  it('retried steps are not counted as failed in the folded line', () => {
    const groups = transcriptGroups([tool('t1', 'ee', 'failed', true), tool('t2', 'drive.list')])
    const steps = groups[0]!.kind === 'tools' ? groups[0]!.steps : []
    expect(toolGroupSummary(steps).failed).toBe(0)
  })
})
