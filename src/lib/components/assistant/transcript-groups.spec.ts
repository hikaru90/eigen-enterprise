import type { NucleusChatEntry } from './nucleus-chat'
import { describe, expect, it } from 'vitest'
import { toolGroupSummary, transcriptGroups } from './transcript-groups'

const tool = (key: string, name: string, status: 'running' | 'done' | 'failed' | null = 'done') =>
  ({
    key,
    role: 'tool_preview',
    tool: name,
    inputSummary: null,
    stepId: key,
    status,
    resultSummary: null,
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
