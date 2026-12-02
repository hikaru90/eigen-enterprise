import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { createFollowUpTools } from './follow-up-tools'

const SESSION = '0b6d3c1e-2f43-4a59-9d39-9b1d7f1c2a10'
const NOW = new Date('2026-12-03T10:00:00Z')

function store() {
  return {
    schedule: vi.fn(
      async (_u: string, i: { sessionId: string; checkText: string; dueAt: Date }) => ({
        id: 'f-1',
        sessionId: i.sessionId,
        checkText: i.checkText,
        dueAt: i.dueAt.toISOString(),
        status: 'pending' as const,
        firedAt: null,
        error: null,
        createdAt: NOW.toISOString(),
      }),
    ),
    list: vi.fn(async () => []),
    cancel: vi.fn(async () => true),
  }
}

const inChat: ToolContext = {
  principal: { id: 'u-1', kind: 'human', roles: ['member'], via: 'brain', agentId: 'orchestrator' },
  requestId: 'r',
  conversation: { agentId: 'orchestrator', sessionId: SESSION },
}

function tool(name: string, s = store()) {
  const t = createFollowUpTools({ store: async () => s, now: () => NOW }).find(
    (d) => d.name === name,
  )
  if (!t) throw new Error(name)
  return { t, s }
}

describe('assistant.follow_up_schedule (wish 8ec921d9)', () => {
  it('schedules the check in the chat the brain is talking in', async () => {
    const { t, s } = tool('assistant.follow_up_schedule')
    const out = await t.handler(inChat, { check: 'Is the acme-site deploy done?', in_minutes: 10 })
    expect(s.schedule).toHaveBeenCalledWith('u-1', {
      agentId: 'orchestrator',
      sessionId: SESSION,
      checkText: 'Is the acme-site deploy done?',
      dueAt: new Date('2026-12-03T10:10:00Z'),
    })
    expect(out).toMatchObject({ followUp: { id: 'f-1', dueAt: '2026-12-03T10:10:00.000Z' } })
  })

  it('outside a chat (CLI) it needs the chat named, and fails loud otherwise', async () => {
    const { t, s } = tool('assistant.follow_up_schedule')
    const cli: ToolContext = {
      principal: { id: 'u-1', kind: 'human', roles: ['member'] },
      requestId: 'r',
    }
    await expect(t.handler(cli, { check: 'x', in_minutes: 5 })).rejects.toThrow(/session_id/)
    await t.handler(cli, { check: 'x', in_minutes: 5, session_id: SESSION })
    expect(s.schedule.mock.calls[0]![1]).toMatchObject({
      sessionId: SESSION,
      agentId: 'orchestrator',
    })
  })

  it('refuses a time in the past or without exactly one of in_minutes / at', async () => {
    const { t } = tool('assistant.follow_up_schedule')
    await expect(t.handler(inChat, { check: 'x', at: '2026-12-01T00:00:00Z' })).rejects.toThrow(
      /future/,
    )
    await expect(t.handler(inChat, { check: 'x' })).rejects.toThrow(/exactly one/)
  })

  it('runs as a person only', async () => {
    const { t } = tool('assistant.follow_up_schedule')
    const agent: ToolContext = {
      principal: { id: 'a', kind: 'agent', roles: ['agent'] },
      requestId: 'r',
    }
    await expect(
      t.handler(agent, { check: 'x', in_minutes: 5, session_id: SESSION }),
    ).rejects.toThrow(/person/)
  })
})

describe('assistant.follow_up_list / follow_up_cancel', () => {
  it('lists the person’s follow-ups and cancels a pending one', async () => {
    const s = store()
    expect(await tool('assistant.follow_up_list', s).t.handler(inChat, {})).toEqual({
      followUps: [],
    })
    expect(
      await tool('assistant.follow_up_cancel', s).t.handler(inChat, {
        id: '3f9a1c2e-1b2c-4d5e-8f90-123456789abc',
      }),
    ).toEqual({ cancelled: true })
    s.cancel.mockResolvedValueOnce(false)
    await expect(
      tool('assistant.follow_up_cancel', s).t.handler(inChat, {
        id: '3f9a1c2e-1b2c-4d5e-8f90-123456789abc',
      }),
    ).rejects.toThrow(/no pending/)
  })
})
