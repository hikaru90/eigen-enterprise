import type { ToolContext } from './types'
import { describe, expect, it, vi } from 'vitest'
import type { SecurityView } from '$lib/security/types'
import { createSecurityTools, KERNEL_SECURITY_TOOL_NAMES, type SecurityPort } from './security-tools'

const admin: ToolContext = { principal: { id: 'ana', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r' }
const bot: ToolContext = { principal: { id: 'bot', kind: 'agent', roles: ['admin'] }, requestId: 'r' }
const view: SecurityView = { lastCheckedAt: null, running: false, counts: { critical: 0, attention: 0, unknown: 0, ok: 0, accepted: 0 }, checks: [], history: [] }

function setup(answer = true) {
  const port: SecurityPort = { status: vi.fn(async () => view), run: vi.fn(async () => answer), accept: vi.fn(async () => answer), undoAccept: vi.fn(async () => answer) }
  const tools = createSecurityTools({ port })
  return { port, tools, tool: (name: string) => tools.find((t) => t.name === name)! }
}

describe('security tools', () => {
  it('are the owner’s and admins’ only; accepting always waits for a person', () => {
    const { tools, tool } = setup()
    expect(tools.map((t) => t.name)).toEqual([...KERNEL_SECURITY_TOOL_NAMES])
    for (const t of tools) expect(t.permission.roles).toEqual(['admin'])
    expect(tool('security.status').auditClass).toBe('read')
    expect(tool('security.accept').approvalAlways).toBe(true)
  })

  it('run as the person, and answer the new state', async () => {
    const { port, tool } = setup()
    expect(await tool('security.check_now').handler(admin, {})).toEqual(view)
    await tool('security.accept').handler(admin, { check_id: 'keys_admin', note: ' my laptop ' })
    expect(port.accept).toHaveBeenCalledWith('keys_admin', 'ana', 'my laptop')
    await tool('security.undo_accept').handler(admin, { check_id: 'keys_admin' })
    expect(port.undoAccept).toHaveBeenCalledWith('keys_admin', 'ana')
    await expect(tool('security.status').handler(bot, {})).rejects.toMatchObject({ code: 'no_person' })
  })

  it('refuse a second run, a finding that is not open, an empty note and an unknown check', async () => {
    const { tool } = setup(false)
    await expect(tool('security.check_now').handler(admin, {})).rejects.toMatchObject({ code: 'run_in_progress' })
    await expect(tool('security.accept').handler(admin, { check_id: 'keys_admin', note: 'x' })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(tool('security.undo_accept').handler(admin, { check_id: 'keys_admin' })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(tool('security.accept').inputSchema.safeParse({ check_id: 'keys_admin', note: '  ' }).success).toBe(false)
    expect(tool('security.accept').inputSchema.safeParse({ check_id: 'nope', note: 'x' }).success).toBe(false)
  })
})
