import type { ToolContext } from './types'
import { describe, expect, it, vi } from 'vitest'
import { createDashboardTools, type DashboardPort } from './dashboard-tools'

const human: ToolContext = { principal: { id: 'ann', kind: 'human', roles: ['member'] }, requestId: 'r' }
const agent: ToolContext = { principal: { id: 'bot', kind: 'agent', roles: ['member'] }, requestId: 'r' }
const emptyInbox = { messages: null, coworkers: null, calls: null, today: null, email: null, drive: null }

function setup() {
  const port: DashboardPort = {
    inbox: vi.fn(async () => emptyInbox),
    sections: vi.fn(async () => ({ hidden: [], order: [] })),
    setSections: vi.fn(async () => {}),
  }
  const [inbox, sections, setSections] = createDashboardTools({ port })
  return { port, inbox, sections, setSections }
}

describe('dashboard tools (wish 57d4249f)', () => {
  it('dashboard.inbox is a read for members and admins, as the caller', async () => {
    const { port, inbox } = setup()
    expect(inbox.name).toBe('dashboard.inbox')
    expect(inbox.auditClass).toBe('read')
    expect(inbox.permission.roles).toEqual(['admin', 'member'])
    expect(await inbox.handler(human, {})).toEqual(emptyInbox)
    expect(port.inbox).toHaveBeenCalledWith(human)
  })

  it('only a person has a dashboard', async () => {
    const { inbox, sections } = setup()
    await expect(inbox.handler(agent, {})).rejects.toThrow(/only a person/)
    await expect(sections.handler(agent, {})).rejects.toThrow(/only a person/)
  })

  it('dashboard.sections reads the caller’s own choice', async () => {
    const { port, sections } = setup()
    expect(sections.auditClass).toBe('read')
    await sections.handler(human, {})
    expect(port.sections).toHaveBeenCalledWith('ann')
  })

  it('dashboard.set_sections saves a valid choice for the caller and refuses a repeated section', async () => {
    const { port, setSections } = setup()
    expect(setSections.auditClass).toBe('mutate')
    expect(await setSections.handler(human, { hidden: ['drive'], order: ['email'] })).toEqual({ hidden: ['drive'], order: ['email'] })
    expect(port.setSections).toHaveBeenCalledWith('ann', { hidden: ['drive'], order: ['email'] })
    await expect(setSections.handler(human, { hidden: [], order: ['email', 'email'] })).rejects.toThrow(/twice/)
  })
})
