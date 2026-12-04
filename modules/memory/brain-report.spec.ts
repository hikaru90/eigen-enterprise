import { describe, expect, it } from 'vitest'
import { parseBrainItemReport } from '$lib/server/brain/intake/types'
import { memoryManifest } from './manifest'
import {
  MEMORY_BRAIN_KINDS,
  memoryDocumentDeleted,
  memoryDocumentReport,
  memoryProjectItem,
  reconcileReports,
} from './brain-report'

/** Memory's reports to the brain (plan/phase-brain-wiki.md W1): company documents and projects only. */
describe('memory → brain reports', () => {
  const doc = {
    driveFileId: 'f1',
    ownerId: 'u1',
    title: 'Pricing',
    body: 'Per seat.',
    visibility: 'company' as const,
    updatedAt: new Date('2026-12-01T10:00:00Z'),
  }

  it('the manifest declares the kinds it reports and owns the brain namespace', () => {
    // …plus `correction`: brain.wiki_correct (Memory's tool, plan/phase-brain-wiki.md W5) reports a member's wiki correction.
    expect(memoryManifest.brain).toEqual({ kinds: [...MEMORY_BRAIN_KINDS, 'correction'] })
    expect(memoryManifest.toolNamespaces).toContain('brain')
  })

  it('a company document is an upsert with company audience; a private one a delete', () => {
    const r = memoryDocumentReport(doc)
    expect(parseBrainItemReport(r)).toEqual(r)
    expect(r).toMatchObject({
      op: 'upsert',
      item: { sourceModule: 'memory', sourceKind: 'document', sourceId: 'f1', version: doc.updatedAt.getTime(), ownerUserId: 'u1', audience: { kind: 'company' }, text: 'Per seat.', ref: '/m/drive/file/f1' },
    })
    expect(memoryDocumentReport({ ...doc, visibility: 'private' }, 99)).toEqual({ op: 'delete', key: { sourceModule: 'memory', sourceKind: 'document', sourceId: 'f1' }, version: 99 })
    expect(memoryDocumentDeleted('f1', 5)).toMatchObject({ op: 'delete', version: 5 })
  })

  it('a project is its name, status and deadline, with its id as an entity hint', () => {
    const item = memoryProjectItem({ id: 'p1', ownerId: 'u1', label: 'Launch', projectStatus: 'active', targetDate: new Date('2027-01-15T00:00:00Z'), updatedAt: doc.updatedAt })
    expect(item).toMatchObject({ sourceKind: 'project', title: 'Launch', text: '# Launch\n\nStatus: active\nDeadline: 2027-01-15', entityHints: { projectId: 'p1' }, ref: '/m/memory/projects/p1' })
  })

  it('reconcile reports what changed or left, versioning a delete just past the intake', () => {
    const t = (ms: number) => new Date(ms)
    const reports = reconcileReports(
      [
        { id: 'same', updatedAt: t(10) },
        { id: 'changed', updatedAt: t(20) },
        { id: 'new', updatedAt: t(30) },
      ],
      new Map([
        ['same', 10],
        ['changed', 15],
        ['gone', 40],
      ]),
      (row) => ({ op: 'delete', key: { sourceModule: 'm', sourceKind: 'k', sourceId: `up:${row.id}` }, version: row.updatedAt.getTime() }),
      (id, version) => ({ op: 'delete', key: { sourceModule: 'm', sourceKind: 'k', sourceId: `del:${id}` }, version }),
    )
    expect(reports.map((r) => (r.op === 'delete' ? `${r.key.sourceId}@${r.version}` : ''))).toEqual(['up:changed@20', 'up:new@30', 'del:gone@41'])
  })
})
