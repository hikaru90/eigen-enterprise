import type { ToolContext } from './types'
import { describe, expect, it, vi } from 'vitest'
import { createDashboardTools, type DashboardPort } from './dashboard-tools'

const human: ToolContext = { principal: { id: 'ann', kind: 'human', roles: ['member'] }, requestId: 'r' }
const agent: ToolContext = { principal: { id: 'bot', kind: 'agent', roles: ['member'] }, requestId: 'r' }
const emptyInbox = { messages: null, coworkers: null, calls: null, today: null, email: null, drive: null, recap: null, security: null, failed: [] }

function setup() {
  const port: DashboardPort = {
    inbox: vi.fn(async () => emptyInbox),
    sections: vi.fn(async () => ({ hidden: [], order: [] })),
    setSections: vi.fn(async () => {}),
    doneKeys: vi.fn(async () => ['approval:a1']),
    markDone: vi.fn(async () => {}),
    undoDone: vi.fn(async () => {}),
  }
  const [inbox, sections, setSections, done, undone, doneList] = createDashboardTools({ port })
  return { port, inbox, sections, setSections, done, undone, doneList }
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

  it('dashboard.set_sections sets widths (wish 2508e9b0); leaving widths out keeps the saved ones', async () => {
    const { port, setSections } = setup()
    vi.mocked(port.sections).mockResolvedValue({ hidden: [], order: [], widths: { brain: 'half' } })
    expect(await setSections.handler(human, { hidden: [], order: ['drive'] })).toEqual({ hidden: [], order: ['drive'], widths: { brain: 'half' } })
    expect(await setSections.handler(human, { hidden: [], order: [], widths: { drive: 'quarter' } })).toEqual({ hidden: [], order: [], widths: { drive: 'quarter' } })
    expect(port.setSections).toHaveBeenLastCalledWith('ann', { hidden: [], order: [], widths: { drive: 'quarter' } })
    await expect(setSections.handler(human, { hidden: [], order: [], widths: { drive: 'third' } })).rejects.toThrow()
  })

  it('dashboard.inbox_done ticks off one Needs-you item for the caller only (wish 10323d4d)', async () => {
    const { port, done } = setup()
    expect(done.name).toBe('dashboard.inbox_done')
    expect(done.auditClass).toBe('mutate')
    expect(await done.handler(human, { kind: 'approval', id: 'a2' })).toEqual({ kind: 'approval', id: 'a2', done: true })
    expect(port.markDone).toHaveBeenCalledWith('ann', 'approval:a2')
    await expect(done.handler(agent, { kind: 'approval', id: 'a2' })).rejects.toThrow(/only a person/)
  })

  it('dashboard.inbox_done refuses an unknown kind and an empty id', async () => {
    const { done } = setup()
    expect(done.inputSchema.safeParse({ kind: 'task', id: 'x' }).success).toBe(false)
    expect(done.inputSchema.safeParse({ kind: 'question', id: '' }).success).toBe(false)
  })

  it('dashboard.inbox_undone takes a tick back', async () => {
    const { port, undone } = setup()
    expect(undone.name).toBe('dashboard.inbox_undone')
    expect(await undone.handler(human, { kind: 'question', id: 'q1' })).toEqual({ kind: 'question', id: 'q1', done: false })
    expect(port.undoDone).toHaveBeenCalledWith('ann', 'question:q1')
  })

  it('dashboard.inbox_done_list reads the caller’s ticked-off items', async () => {
    const { port, doneList } = setup()
    expect(doneList.name).toBe('dashboard.inbox_done_list')
    expect(doneList.auditClass).toBe('read')
    expect(await doneList.handler(human, {})).toEqual({ items: [{ kind: 'approval', id: 'a1' }] })
    expect(port.doneKeys).toHaveBeenCalledWith('ann')
  })
})
