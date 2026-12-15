import type { ToolContext } from './types'
import { describe, expect, it } from 'vitest'
import { InMemoryApprovalModeStore, InMemoryApprovalStore, ModeAwareApprovalPolicy } from './approvals'
import { InMemoryEventSink } from './events'
import { createImportTools, KERNEL_IMPORT_TOOL_NAMES, type CompanyImportView, type ImportPort } from './import-tools'
import { KernelRegistry } from './registry'

const admin: ToolContext = { principal: { id: 'u-admin', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r1' }
const member: ToolContext = { principal: { id: 'u-member', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r2' }
const bareAgent: ToolContext = { principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] }, requestId: 'r3' }

const ID = '7c0b8f5e-3f1a-4b8e-9a51-0d6c1c2b3a4f'

function view(over: Partial<CompanyImportView> = {}): CompanyImportView {
  return {
    id: ID,
    status: 'uploaded',
    requestedBy: 'u-admin',
    createdAt: '2026-12-15T12:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    bytes: 3,
    source: { format: 3, company: 'Acme', exportedAt: '2026-12-14T00:00:00.000Z', appVersion: '0.9.0', embeddingModel: 'm1' },
    people: [{ id: 'old-ada', name: 'Ada', email: 'ada@acme.test', role: 'owner', memberId: null, suggestedMemberId: 'u-admin' }],
    members: [{ id: 'u-admin', name: 'Ada', email: 'ada@acme.test', role: 'owner' }],
    ready: false,
    progress: null,
    report: null,
    error: null,
    ...over,
  }
}

function setup() {
  const calls: unknown[] = []
  const port: ImportPort = {
    isAdmin: async (id) => id === 'u-admin',
    start: async (userId, archive) => {
      const parts: Uint8Array[] = []
      for await (const c of archive) parts.push(c)
      calls.push(['start', userId, [...Buffer.concat(parts)]])
      return view()
    },
    assign: async (id, assignments) => {
      calls.push(['assign', id, assignments])
      return id === ID ? view({ ready: true }) : null
    },
    run: async (id, userId) => {
      calls.push(['run', id, userId])
      return id === ID ? view({ status: 'queued', ready: true }) : null
    },
    get: async (id) => (id === ID ? view() : null),
    latest: async () => view(),
  }
  const approvals = new InMemoryApprovalStore()
  const registry = new KernelRegistry({
    eventSink: new InMemoryEventSink(),
    approvalPolicy: new ModeAwareApprovalPolicy(new Set(), new InMemoryApprovalModeStore('allow_all')),
    approvalStore: approvals,
  })
  for (const tool of createImportTools({ port })) registry.register(tool)
  const approved = async (name: string, input: unknown, ctx: ToolContext) => {
    const gated = await registry.execute(name, input, ctx).catch((e) => e)
    expect(gated).toMatchObject({ code: 'approval_required' })
    await approvals.decide(gated.details.approvalId, 'approved', 'u-admin')
    return registry.execute(name, input, ctx)
  }
  return { registry, calls, approved }
}

describe('company import tools', () => {
  it('registers start, assign, run and status', () => {
    expect(createImportTools({ port: {} as ImportPort }).map((t) => t.name)).toEqual([...KERNEL_IMPORT_TOOL_NAMES])
  })

  it('every writing step waits for a person’s approval, whatever the approval mode', async () => {
    const { registry } = setup()
    for (const [name, input] of [
      ['kernel.import_company_start', { archive_base64: 'AQID' }],
      ['kernel.import_company_assign', { id: ID, assignments: { 'old-ada': 'u-admin' } }],
      ['kernel.import_company_run', { id: ID }],
    ] as const) {
      await expect(registry.execute(name, input, admin)).rejects.toMatchObject({ code: 'approval_required' })
    }
  })

  it('start hands the archive’s bytes to the import and returns the people with their suggested members', async () => {
    const { approved, calls } = setup()
    const out = (await approved('kernel.import_company_start', { archive_base64: 'AQID' }, admin)) as CompanyImportView
    expect(calls).toEqual([['start', 'u-admin', [1, 2, 3]]])
    expect(out.people[0]).toMatchObject({ memberId: null, suggestedMemberId: 'u-admin' })
  })

  it('assign and run pass through; status without id is the newest import', async () => {
    const { approved, registry, calls } = setup()
    await approved('kernel.import_company_assign', { id: ID, assignments: { 'old-ada': 'u-admin' } }, admin)
    await approved('kernel.import_company_run', { id: ID }, admin)
    expect(calls).toEqual([
      ['assign', ID, { 'old-ada': 'u-admin' }],
      ['run', ID, 'u-admin'],
    ])
    expect(await registry.execute('kernel.import_company_status', {}, admin)).toMatchObject({ import: { id: ID } })
  })

  it('refuses a person who is not an admin, and a call that runs as no person', async () => {
    const { registry } = setup()
    await expect(registry.execute('kernel.import_company_status', { id: ID }, member)).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(registry.execute('kernel.import_company_status', {}, bareAgent)).rejects.toMatchObject({ code: 'no_person' })
  })

  it('an unknown import is invalid input', async () => {
    const { registry } = setup()
    await expect(registry.execute('kernel.import_company_status', { id: '00000000-0000-4000-8000-000000000000' }, admin)).rejects.toMatchObject({
      code: 'invalid_input',
    })
  })
})
