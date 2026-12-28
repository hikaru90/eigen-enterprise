import type { CallDto } from '$lib/calls/wire'
import type { ToolContext } from '$lib/kernel/types'
import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { createShellTools, KERNEL_SHELL_TOOL_NAMES, shellAttentionSchema } from '$lib/kernel/shell-tools'
import { buildShellAttention, callsNeedingMe, CALLS_LOOKED_AT, unansweredInvitations, type ShellAttentionDeps } from './attention'

const NOW = new Date('2026-12-20T12:00:00.000Z')
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString()

type Part = CallDto['participants'][number]
const person = (userId: string, p: Partial<Part> = {}): Part => ({
  userId,
  name: userId,
  guest: false,
  response: 'none',
  joinedAt: null,
  leftAt: null,
  inRoom: false,
  transcribing: true,
  ...p,
})
const call = (c: Partial<CallDto> & Pick<CallDto, 'id' | 'state' | 'startedBy' | 'participants'>): CallDto =>
  ({
    contextKind: 'dm',
    contextId: null,
    title: c.id,
    startedByName: c.startedBy,
    startedAt: ago(30),
    answeredAt: null,
    endedAt: null,
    ringUntil: ago(29),
    scheduledStart: null,
    scheduledEnd: null,
    closesAt: null,
    externalUrl: null,
    transcriptionOff: null,
    guests: [],
    brain: { on: false },
    agenda: [],
    ...c,
  }) as unknown as CallDto

describe('callsNeedingMe: ringing, waiting and missed since I was last in a call', () => {
  it('counts a call ringing for me now, not one I started or whose ring window closed', () => {
    const ringing = call({ id: 'r', state: 'ringing', startedBy: 'bo', ringUntil: new Date(NOW.getTime() + 20_000).toISOString(), participants: [person('bo', { inRoom: true }), person('me')] })
    const mine = call({ id: 'm', state: 'ringing', startedBy: 'me', ringUntil: new Date(NOW.getTime() + 20_000).toISOString(), participants: [person('me', { inRoom: true }), person('bo')] })
    expect(callsNeedingMe([ringing, mine], 'me', NOW, null)).toBe(1)
    expect(callsNeedingMe([{ ...ringing, ringUntil: ago(1) }], 'me', NOW, null)).toBe(0)
  })

  it('counts a meeting where people wait for me (Calls’ waitingForMe), not one I declined', () => {
    const meeting = call({ id: 'w', state: 'active', startedBy: 'bo', scheduledStart: ago(5), scheduledEnd: ago(-25), participants: [person('bo', { inRoom: true, joinedAt: ago(4) }), person('me')] })
    expect(callsNeedingMe([meeting], 'me', NOW, null)).toBe(1)
    expect(callsNeedingMe([{ ...meeting, participants: [person('bo', { inRoom: true }), person('me', { response: 'declined' })] }], 'me', NOW, null)).toBe(0)
  })

  it('counts calls I missed since I was last in a call; joining or calling back clears the older ones', () => {
    const missed = call({ id: 'x', state: 'missed', startedBy: 'bo', startedAt: ago(60), participants: [person('bo'), person('me')] })
    const meetingMissed = call({ id: 'y', state: 'ended', startedBy: 'cy', startedAt: ago(50), participants: [person('cy', { joinedAt: ago(50) }), person('me')] })
    const declined = call({ id: 'z', state: 'ended', startedBy: 'cy', startedAt: ago(45), participants: [person('cy'), person('me', { response: 'declined' })] })
    expect(callsNeedingMe([missed, meetingMissed, declined], 'me', NOW, null)).toBe(2)
    const calledBack = call({ id: 'b', state: 'ended', startedBy: 'me', startedAt: ago(55), participants: [person('me', { joinedAt: ago(55) }), person('bo', { joinedAt: ago(54) })] })
    // I called Bo back after his missed call: only the later meeting I missed still counts.
    expect(callsNeedingMe([missed, meetingMissed, calledBack], 'me', NOW, null)).toBe(1)
  })

  it('an outgoing call nobody answered is not mine to have missed', () => {
    expect(callsNeedingMe([call({ id: 'o', state: 'missed', startedBy: 'me', participants: [person('me'), person('bo')] })], 'me', NOW, null)).toBe(0)
  })

  it('leaves out missed calls I have seen on the Calls page, not one missed since (wish 59c52197)', () => {
    const seen = call({ id: 's', state: 'missed', startedBy: 'bo', startedAt: ago(60), endedAt: ago(59), participants: [person('bo'), person('me')] })
    // It still rang when I looked, and was missed after.
    const later = call({ id: 'l', state: 'missed', startedBy: 'bo', startedAt: ago(31), endedAt: ago(29), participants: [person('bo'), person('me')] })
    expect(callsNeedingMe([seen, later], 'me', NOW, null)).toBe(2)
    expect(callsNeedingMe([seen, later], 'me', NOW, ago(30))).toBe(1)
    expect(callsNeedingMe([seen, later], 'me', NOW, ago(10))).toBe(0)
    const ringing = call({ id: 'r', state: 'ringing', startedBy: 'bo', ringUntil: ago(-1), participants: [person('bo', { inRoom: true }), person('me')] })
    expect(callsNeedingMe([ringing], 'me', NOW, ago(0))).toBe(1)
  })
})

describe('unansweredInvitations', () => {
  const occ = (id: string, myResponse: string | null, extra: Partial<{ seriesId: string | null; status: string }> = {}) => ({
    event: { id, seriesId: null, status: 'confirmed', myResponse, ...extra },
  })
  it('counts colleagues’ invitations without my answer, a series once, called-off events and colleagues’ busy blocks left out', () => {
    expect(
      unansweredInvitations([
        occ('e1', 'needs_action'),
        occ('s1', 'needs_action'),
        occ('s1', 'needs_action'),
        occ('c1', 'needs_action', { seriesId: 's1' }),
        occ('e2', 'accepted'),
        occ('e3', null),
        occ('e4', 'needs_action', { status: 'cancelled' }),
        { event: null },
      ]),
    ).toBe(2)
  })
})

function deps(over: Partial<ShellAttentionDeps> & { tools?: Record<string, unknown> } = {}): ShellAttentionDeps & { run: ReturnType<typeof vi.fn> } {
  const tools: Record<string, unknown> = {
    'messages.list_channels': { conversations: [{ unread: 2 }, { unread: 0 }, {}] },
    'email.mailbox_list': {
      mailboxes: [
        { disabled: false, folders: { inbox: { total: 9, unread: 3 }, spam: { total: 4, unread: 4 } } },
        { disabled: true, folders: { inbox: { total: 2, unread: 2 } } },
      ],
    },
    'calls.list': { calls: [call({ id: 'x', state: 'missed', startedBy: 'bo', participants: [person('bo'), person('me')] })] },
    'calendar.list': { occurrences: [{ event: { id: 'e1', seriesId: null, status: 'confirmed', myResponse: 'needs_action' } }] },
    'calendar.proposals': { proposals: [{ id: 'p1' }, { id: 'p2' }] },
    'website.app_list': { services: [{ name: 'shop', status: 'failed' }, { name: 'blog', status: 'healthy' }] },
    'substrate.status': { managed: true, certificates: [{ host: 'acme.test', state: 'failing' }, { host: 'www.acme.test', state: 'issued' }] },
    ...over.tools,
  }
  const run = vi.fn(async (tool: string) => {
    if (!(tool in tools)) throw new Error(`unexpected tool ${tool}`)
    const out = tools[tool]
    if (out instanceof Error) throw out
    return out
  })
  return { now: () => NOW, active: async () => true, userId: 'me', admin: true, ...over, run: run as never } as never
}

describe('buildShellAttention', () => {
  it('counts each module from its own read tool as the person, all at once', async () => {
    const d = deps()
    expect(await buildShellAttention(d, { messages: true })).toEqual({
      counts: [
        { module: 'messages', count: 2 },
        { module: 'email', count: 3 },
        { module: 'calls', count: 1 },
        { module: 'calendar', count: 3 },
      ],
      attention: [
        {
          module: 'website',
          reasons: [
            { kind: 'app_failed', subject: 'shop' },
            { kind: 'certificate_failing', subject: 'acme.test' },
          ],
        },
      ],
      failed: [],
    })
    expect(d.run).toHaveBeenCalledWith('calls.list', { limit: CALLS_LOOKED_AT })
    expect(d.run).toHaveBeenCalledWith('calendar.list', { from: NOW.toISOString(), to: new Date(NOW.getTime() + 62 * 86_400_000).toISOString() })
  })

  it('takes the seen mark from calls.list', async () => {
    const seen = { calls: [call({ id: 'x', state: 'missed', startedBy: 'bo', endedAt: ago(5), participants: [person('bo'), person('me')] })], missed_seen_at: ago(1) }
    const out = await buildShellAttention(deps({ tools: { 'calls.list': seen } }), { messages: false })
    expect(out.counts).toContainEqual({ module: 'calls', count: 0 })
  })

  it('the sidebar leaves Messages out (its live counter counts); a module that is off is not run and absent', async () => {
    const d = deps({ active: async (id) => id !== 'calendar' })
    const out = await buildShellAttention(d, { messages: false })
    expect(out.counts.map((c) => c.module)).toEqual(['email', 'calls'])
    expect(d.run).not.toHaveBeenCalledWith('messages.list_channels', expect.anything())
    expect(d.run).not.toHaveBeenCalledWith('calendar.list', expect.anything())
  })

  it('a member gets no Website mark and its admin reads are not run', async () => {
    const d = deps({ admin: false })
    expect((await buildShellAttention(d, { messages: false })).attention).toEqual([])
    expect(d.run).not.toHaveBeenCalledWith('website.app_list', expect.anything())
  })

  it('no mark when every app is healthy and no certificate fails; without ee only the apps count', async () => {
    const healthy = deps({ tools: { 'website.app_list': { services: [{ name: 'blog', status: 'healthy' }] }, 'substrate.status': { managed: false } } })
    expect((await buildShellAttention(healthy, { messages: false })).attention).toEqual([])
  })

  it('a module whose read fails is logged with its id, reported and left out; the others still count', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps({ tools: { 'calls.list': new KernelError('not_configured', 'calls store down') } })
    const out = await buildShellAttention(d, { messages: false })
    expect(out.counts.map((c) => c.module)).toEqual(['email', 'calendar'])
    expect(out.failed).toEqual([{ module: 'calls', error: 'calls store down' }])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('calls'), expect.any(KernelError))
    log.mockRestore()
  })
})

describe('shell.attention: the tool', () => {
  const ctx = (kind: 'human' | 'agent'): ToolContext => ({ principal: { id: 'me', kind, roles: ['member'] }, requestId: 'r' })
  const view = { counts: [{ module: 'email' as const, count: 1 }], attention: [], failed: [] }
  const [tool] = createShellTools({ port: { attention: async () => view } })

  it('is a kernel read for admins and members, with its output contract', async () => {
    expect(KERNEL_SHELL_TOOL_NAMES).toEqual(['shell.attention'])
    expect(tool).toMatchObject({ name: 'shell.attention', module: 'kernel', auditClass: 'read', permission: { roles: ['admin', 'member'] } })
    expect(shellAttentionSchema.parse(await tool.handler(ctx('human'), {}))).toEqual(view)
  })

  it('belongs to a person: the agent alone is refused', async () => {
    await expect(Promise.resolve(tool.handler(ctx('agent'), {}))).rejects.toMatchObject({ code: 'permission_denied' })
  })
})
