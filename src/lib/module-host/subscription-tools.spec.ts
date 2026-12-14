import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { createModuleSubscriptionTools, moduleSubscriptionsOutput, type ModuleSubscriptionPort } from './subscription-tools'
import type { ModuleSubscriptionStatus } from './subscriptions'

const admin: ToolContext = { principal: { id: 'u1', kind: 'human', roles: ['admin'] }, requestId: 'r' }
const agent: ToolContext = { principal: { id: 'a1', kind: 'agent', roles: ['agent'] }, requestId: 'r' }

const row: ModuleSubscriptionStatus = {
  id: 'crm',
  version: '1.0.0',
  types: ['contacts.created', 'contacts.updated'],
  active: true,
  lastDeliveredAt: '2026-12-14T10:00:00.000Z',
  waiting: 3,
  waitingCapped: false,
  oldestWaitingAt: '2026-12-14T10:01:00.000Z',
  failing: { since: '2026-12-14T10:01:01.000Z', attempts: 2, nextAttemptAt: '2026-12-14T10:01:05.000Z', error: 'crm table locked' },
  dropped: 0,
}

function port(canManage = true): ModuleSubscriptionPort {
  return { canManage: vi.fn(async () => canManage), status: vi.fn(async () => [row]) }
}
const tool = (p: ModuleSubscriptionPort) => createModuleSubscriptionTools({ port: p })[0]!

describe('kernel.module_subscriptions', () => {
  it('is a read for the owner or an admin, in the kernel module', () => {
    const t = tool(port())
    expect([t.name, t.module, t.auditClass, t.permission.roles]).toEqual(['kernel.module_subscriptions', 'kernel', 'read', ['admin', 'agent']])
  })

  it('answers every subscribed module with its lag and failure, in the output schema', async () => {
    const out = await tool(port()).handler(admin, {})
    expect(out).toEqual({ modules: [row] })
    expect(moduleSubscriptionsOutput.parse(out)).toEqual({ modules: [row] })
  })

  it('refuses a member and a call that is no person', async () => {
    await expect(tool(port(false)).handler(admin, {})).rejects.toThrow(/Only the owner or an admin/)
    await expect(tool(port()).handler(agent, {})).rejects.toThrow(/runs as a person/)
  })
})
