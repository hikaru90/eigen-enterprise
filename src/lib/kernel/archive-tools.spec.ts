import { describe, expect, it, vi } from 'vitest'
import { ArchiveError } from '$lib/server/archive/types'
import { createArchiveTools, KERNEL_ARCHIVE_TOOL_NAMES, type ArchiveDetailView, type ArchivePort } from './archive-tools'
import { KernelError } from './errors'
import type { ToolContext } from './types'

const owner: ToolContext = { principal: { id: 'ana', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r' }
const member: ToolContext = { principal: { id: 'max', kind: 'human', roles: ['member'] }, requestId: 'r' }
const bot: ToolContext = { principal: { id: 'bot', kind: 'agent', roles: ['admin'] }, requestId: 'r' }
const DOC = '00000000-0000-4000-8000-000000000001'

const detail = (createdBy: string): ArchiveDetailView => ({
  document: {
    id: DOC,
    number: 'A-2026-000001',
    originalSha256: 'a'.repeat(64),
    filename: 'r.pdf',
    mime: 'application/pdf',
    size: 3,
    source: { kind: 'upload' },
    retentionClass: 'voucher',
    receivedAt: '2026-12-21T00:00:00.000Z',
    documentDate: null,
    retainUntil: '2034-12-31',
    status: 'active',
    voidReason: null,
    currentVersion: 1,
    createdAt: '2026-12-21T00:00:00.000Z',
    createdBy: { id: createdBy, kind: 'human', name: createdBy },
  },
  metadata: { docType: 'receipt' },
  renditions: [],
  links: [],
  holds: [],
})

function setup(opts: { createdBy?: string; planRefuses?: boolean } = {}) {
  const port = {
    member: vi.fn(async (id: string) => (id === 'ana' ? { name: 'Ana', admin: true } : id === 'max' ? { name: 'Max', admin: false } : null)),
    assertLedger: vi.fn(async () => {
      if (opts.planRefuses) throw new KernelError('plan_limit', 'not on Free', { limit: 'ledger' })
    }),
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    get: vi.fn(async () => detail(opts.createdBy ?? 'max')),
    history: vi.fn(async () => ({ versions: [], events: [] })),
    readFile: vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3]), mime: 'application/pdf', filename: 'r.pdf' })),
    counts: vi.fn(async () => []),
    holds: vi.fn(async () => []),
    settings: vi.fn(async () => ({ financialInstitution: true, updatedAt: '2026-12-21T00:00:00.000Z' })),
    put: vi.fn(async () => ({ documentId: DOC, number: 'A-2026-000001', retainUntil: '2034-12-31', existing: false })),
    amend: vi.fn(async () => {
      throw new ArchiveError('shortening', 'shortening a retention period needs four eyes')
    }),
    void: vi.fn(async () => undefined),
    link: vi.fn(async () => ({ linkId: 'l' })),
    addRendition: vi.fn(async () => ({ renditionId: 'r', sha256: 'b'.repeat(64) })),
    hold: vi.fn(async () => ({ holdId: 'h' })),
    release: vi.fn(async () => undefined),
    setSettings: vi.fn(async () => ({ financialInstitution: true, extended: 2 })),
    verify: vi.fn(async () => ({ ledger: { ok: true as const, count: 1, headSeq: 1, headHash: 'h' }, blobs: { ok: true, checked: 1, bad: [] } })),
  } satisfies ArchivePort
  const tools = createArchiveTools({ port })
  return { port, tools, tool: (name: string) => tools.find((t) => t.name === name)! }
}

describe('archive tools', () => {
  it('are all registered, none destructive, every mutation with its activity', () => {
    const { tools } = setup()
    expect(tools.map((t) => t.name)).toEqual([...KERNEL_ARCHIVE_TOOL_NAMES])
    for (const t of tools) {
      expect(t.approvalRisk).not.toBe('destructive')
      if (t.auditClass !== 'read') expect(t.activity).toBeTypeOf('function')
    }
  })

  it('archives as the person, Pro-gated, with the person as evidence and the upload as source', async () => {
    const { port, tool } = setup()
    const out = await tool('archive.put').handler(member, {
      filename: 'r.pdf',
      mime: 'application/pdf',
      base64: Buffer.from('abc').toString('base64'),
      retentionClass: 'voucher',
      metadata: { docType: 'receipt' },
    })
    expect(out).toMatchObject({ number: 'A-2026-000001', existing: false })
    expect(port.put).toHaveBeenCalledWith(
      { id: 'max', kind: 'human', name: 'Max' },
      expect.objectContaining({ source: { kind: 'upload' }, evidence: { by: 'person', userId: 'max' } }),
    )
    const refused = setup({ planRefuses: true })
    await expect(
      refused.tool('archive.put').handler(member, { filename: 'r.pdf', mime: 'application/pdf', base64: 'YWJj', retentionClass: 'voucher', metadata: { docType: 'receipt' } }),
    ).rejects.toMatchObject({ code: 'plan_limit' })
    expect(refused.port.put).not.toHaveBeenCalled()
  })

  it('reading, holds, release and verify never ask the plan', async () => {
    const { port, tool } = setup({ planRefuses: true })
    await tool('archive.list').handler(owner, {})
    await tool('archive.get').handler(owner, { id: DOC })
    await tool('archive.hold').handler(owner, { fiscalYear: 2026, reason: 'audit' })
    await tool('archive.release').handler(owner, { holdId: '00000000-0000-4000-8000-000000000002', reason: 'closed' })
    await tool('archive.verify').handler(owner, {})
    expect(port.assertLedger).not.toHaveBeenCalled()
  })

  it('shows a member only what they archived, and keeps management for the owner and admins', async () => {
    const { port, tool } = setup({ createdBy: 'ana' })
    await tool('archive.list').handler(member, {})
    expect(port.list).toHaveBeenCalledWith(expect.objectContaining({ createdBy: 'max', limit: 50 }))
    await tool('archive.list').handler(owner, {})
    expect(port.list).toHaveBeenLastCalledWith(expect.not.objectContaining({ createdBy: expect.anything() }))
    await expect(tool('archive.get').handler(member, { id: DOC })).rejects.toMatchObject({ code: 'data_not_found' })
    await expect(tool('archive.file').handler(member, { id: DOC })).rejects.toMatchObject({ code: 'data_not_found' })
    await expect(tool('archive.void').handler(member, { id: DOC, reason: 'dup' })).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(tool('archive.counts').handler(member, {})).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(tool('archive.list').handler(bot, {})).rejects.toMatchObject({ code: 'no_person' })
  })

  it('returns a file as base64 and maps the archive’s refusals to codes', async () => {
    const { tool } = setup()
    expect(await tool('archive.file').handler(member, { id: DOC })).toEqual({ filename: 'r.pdf', mime: 'application/pdf', size: 3, base64: 'AQID' })
    await expect(tool('archive.amend').handler(owner, { id: DOC, retentionClass: 'business_letter', reason: 'wrong kind' })).rejects.toMatchObject({
      code: 'data_conflict',
      details: { archive: 'shortening' },
    })
  })

  it('explains the law as it applies to this company', async () => {
    const { tool } = setup()
    const law = (await tool('archive.law').handler(member, {})) as { financialInstitution: boolean; classes: { retentionClass: string; years: number; lawYears: number }[] }
    expect(law.financialInstitution).toBe(true)
    expect(law.classes.find((c) => c.retentionClass === 'voucher')).toMatchObject({ years: 10, lawYears: 8 })
  })
})
