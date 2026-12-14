import type { ToolContext } from './types'
import { describe, expect, it } from 'vitest'
import { InMemoryApprovalModeStore, InMemoryApprovalStore, ModeAwareApprovalPolicy } from './approvals'
import { isCoreEventType } from './event-catalog'
import { InMemoryEventSink } from './events'
import { delegatedPrincipal } from './principals'
import {
  createPrivacyModeTools,
  KERNEL_PRIVACY_MODE_TOOL_NAMES,
  PRIVACY_MODE_CHANGED,
  resolveShownPeople,
  type PrivacyModeMember,
  type PrivacyModePort,
  type PrivacyModeSetting,
} from './privacy-mode-tools'
import { KernelRegistry } from './registry'

const owner: ToolContext = { principal: { id: 'u-owner', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r1' }
const member: ToolContext = { principal: { id: 'u-mia', kind: 'human', roles: ['member'] }, requestId: 'r2' }
const brainAsMember: ToolContext = { principal: delegatedPrincipal({ id: 'u-mia', roles: ['member'] }, 'orchestrator'), requestId: 'r3' }
const brainAsOwner: ToolContext = { principal: delegatedPrincipal({ id: 'u-owner', roles: ['admin', 'member'] }, 'orchestrator'), requestId: 'r4' }
const bareAgent: ToolContext = { principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] }, requestId: 'r5' }

const MEMBERS: PrivacyModeMember[] = [
  { id: 'u-owner', name: 'Olga Owner', email: 'olga@real.example', kind: 'human' },
  { id: 'u-mia', name: 'Mia Northwind', email: 'mia@northwind.example', kind: 'human' },
  { id: 'u-jo', name: 'Jo Northwind', email: 'Jo@Northwind.example', kind: 'human' },
  { id: 'u-ada', name: 'Ada', email: 'ada@coworkers.local', kind: 'coworker' },
]

function makeRegistry() {
  let setting: PrivacyModeSetting = { on: false, shownUserIds: [] }
  const writes: Array<{ setting: PrivacyModeSetting; actor: string }> = []
  const audits: Array<{ type: string; principalId: string; payload: Record<string, unknown> }> = []
  const port: PrivacyModePort = {
    read: async () => setting,
    members: async () => MEMBERS,
    write: async (next, actor) => {
      writes.push({ setting: next, actor })
      setting = next
    },
    audit: async (e) => {
      audits.push(e)
    },
  }
  const approvals = new InMemoryApprovalStore()
  const events = new InMemoryEventSink()
  const registry = new KernelRegistry({
    eventSink: events,
    approvalPolicy: new ModeAwareApprovalPolicy(new Set(), new InMemoryApprovalModeStore('allow_all')),
    approvalStore: approvals,
  })
  for (const tool of createPrivacyModeTools({ port })) registry.register(tool)
  return { registry, approvals, events, writes, audits }
}

/** The always-on approval wall: a person decides, then the same call runs. */
async function approvedRun(fx: ReturnType<typeof makeRegistry>, input: unknown, ctx: ToolContext): Promise<unknown> {
  const gated = await fx.registry.execute('settings.privacy_mode_set', input, ctx).catch((e) => e)
  expect(gated).toMatchObject({ code: 'approval_required' })
  await fx.approvals.decide(gated.details.approvalId, 'approved', ctx.principal.id)
  return fx.registry.execute('settings.privacy_mode_set', input, ctx)
}

describe('privacy mode tools surface', () => {
  it('is a read and an always-approved, audited switch, for owner and admins', () => {
    const tools = createPrivacyModeTools({ port: {} as PrivacyModePort })
    expect(tools.map((t) => t.name)).toEqual([...KERNEL_PRIVACY_MODE_TOOL_NAMES])
    expect(KERNEL_PRIVACY_MODE_TOOL_NAMES).toEqual(['settings.privacy_mode_get', 'settings.privacy_mode_set'])
    const set = tools.find((t) => t.name === 'settings.privacy_mode_set')
    expect(set).toMatchObject({ auditClass: 'mutate', approvalAlways: true, approvalRisk: 'internal' })
    expect(set?.permission.roles).toEqual(['admin'])
    expect(tools.find((t) => t.name === 'settings.privacy_mode_get')).toMatchObject({ auditClass: 'read', permission: { roles: ['admin'] } })
    expect(isCoreEventType(PRIVACY_MODE_CHANGED)).toBe(true)
  })
})

describe('settings.privacy_mode_get / _set', () => {
  it('is off by default; the owner switches it on with the people who stay shown, after the approval', async () => {
    const fx = makeRegistry()
    expect(await fx.registry.execute('settings.privacy_mode_get', {}, owner)).toEqual({ on: false, shownPeople: [] })

    const out = await approvedRun(fx, { on: true, shown_people: ['mia@northwind.example', 'jo@northwind.example'] }, owner)
    const shown = [
      { id: 'u-mia', name: 'Mia Northwind', email: 'mia@northwind.example' },
      { id: 'u-jo', name: 'Jo Northwind', email: 'Jo@Northwind.example' },
    ]
    expect(out).toEqual({ on: true, shownPeople: shown })
    expect(fx.writes).toEqual([{ setting: { on: true, shownUserIds: ['u-mia', 'u-jo'] }, actor: 'u-owner' }])
    expect(await fx.registry.execute('settings.privacy_mode_get', {}, owner)).toEqual({ on: true, shownPeople: shown })
  })

  it('audits every switch as settings.privacy_mode_changed and with a plain activity line', async () => {
    const fx = makeRegistry()
    await approvedRun(fx, { on: true, shown_people: ['mia@northwind.example'] }, owner)
    await approvedRun(fx, { on: false }, owner)
    expect(fx.audits).toEqual([
      { type: 'settings.privacy_mode_changed', principalId: 'u-owner', payload: { on: true, shownUserIds: ['u-mia'], was: { on: false, shownUserIds: [] } } },
      { type: 'settings.privacy_mode_changed', principalId: 'u-owner', payload: { on: false, shownUserIds: ['u-mia'], was: { on: true, shownUserIds: ['u-mia'] } } },
    ])
    const activity = fx.events.events
      .filter((e) => e.type === 'tool.executed')
      .map((e) => e.payload as { tool: string; ok: boolean; activity?: string })
      .filter((p) => p.tool === 'settings.privacy_mode_set' && p.ok)
      .map((p) => p.activity)
    expect(activity).toEqual(['Switched privacy mode on (1 person shown)', 'Switched privacy mode off'])
  })

  it('omitted shown_people keeps the list; an empty list hides everyone but co-workers', async () => {
    const fx = makeRegistry()
    await approvedRun(fx, { on: true, shown_people: ['mia@northwind.example'] }, owner)
    await approvedRun(fx, { on: false }, owner)
    expect(fx.writes.at(-1)?.setting).toEqual({ on: false, shownUserIds: ['u-mia'] })
    await approvedRun(fx, { on: true, shown_people: [] }, owner)
    expect(fx.writes.at(-1)?.setting).toEqual({ on: true, shownUserIds: [] })
  })

  it('refuses an address no member signs in with, and an AI co-worker, naming them; nothing is written', async () => {
    const fx = makeRegistry()
    await expect(approvedRun(fx, { on: true, shown_people: ['nobody@x.example', 'mia@northwind.example'] }, owner)).rejects.toMatchObject({
      code: 'invalid_input',
      message: expect.stringContaining('nobody@x.example'),
    })
    await expect(approvedRun(fx, { on: true, shown_people: ['ada@coworkers.local'] }, owner)).rejects.toMatchObject({
      code: 'invalid_input',
      message: expect.stringContaining('AI co-worker'),
    })
    expect(fx.writes).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('a member can neither read nor switch it, not even through the brain; a bare agent names no person', async () => {
    const fx = makeRegistry()
    for (const ctx of [member, brainAsMember]) {
      await expect(fx.registry.execute('settings.privacy_mode_get', {}, ctx)).rejects.toMatchObject({ code: 'permission_denied' })
      await expect(fx.registry.execute('settings.privacy_mode_set', { on: true }, ctx)).rejects.toMatchObject({ code: 'permission_denied' })
    }
    await expect(fx.registry.execute('settings.privacy_mode_get', {}, bareAgent)).rejects.toMatchObject({ code: 'permission_denied' })
    expect(fx.writes).toEqual([])
  })

  it('the brain acting for the owner may switch it once the owner approves', async () => {
    const fx = makeRegistry()
    expect(await approvedRun(fx, { on: true, shown_people: [] }, brainAsOwner)).toEqual({ on: true, shownPeople: [] })
  })

  it('only {on, shown_people}: anything else is invalid input before any approval', async () => {
    const fx = makeRegistry()
    for (const input of [{}, { on: 'yes' }, { on: true, shown_people: 'mia@northwind.example' }, { on: true, hidden: [] }]) {
      await expect(fx.registry.execute('settings.privacy_mode_set', input, owner)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    expect(await fx.approvals.listPending()).toHaveLength(0)
  })
})

describe('resolveShownPeople', () => {
  it('matches sign-in addresses case-insensitively, once each, in the order given', () => {
    expect(resolveShownPeople(['JO@northwind.example', ' mia@northwind.example ', 'jo@northwind.example'], MEMBERS)).toEqual(['u-jo', 'u-mia'])
  })
})
