import type { AppDatabase } from '$lib/server/db/context'
import type { BrainItem, BrainItemReport, BrainMetaLevel, BrainQueueItem } from '$lib/server/brain/intake/types'
import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * Memory's reports to the company brain (plan/phase-brain-wiki.md W1): what Memory shares with the
 * whole company — company-visible documents and company-visible projects — and only that (private
 * Memory stays out of the intake in W1a). Narrowing company → private is reported as a delete, so
 * the compilers remove what they built from it.
 *
 * - Documents are reported where Memory writes them (src/lib/server/text-files/service.ts and
 *   delete-all-memories.ts): create, edit, Drive re-index, visibility, delete.
 * - Projects have ~30 write sites over canonical_entity, so they are reconciled instead: on every
 *   intake tick `reconcileMemoryProjects` diffs the company projects against the intake by
 *   updated_at (the version) and reports what changed or left the company audience.
 * - `backfillMemory` reports everything once (brain.intake_backfill); it is the same reconcile.
 *
 * Memory owns the `brain` tool namespace, so `brain.meta_level` (the dial's meta level, CB6) is
 * declared here too.
 */

export const MEMORY_BRAIN_KINDS = ['document', 'project'] as const

const MODULE = 'memory'

// ─── brain.meta_level (shadow) ───────────────────────────────────────────────

export const META_LEVEL_STATE_CHARS = 8_000

export const brainMetaLevel = defineDecisionKind<BrainQueueItem, BrainMetaLevel>({
  id: 'brain.meta_level',
  module: 'brain',
  title: 'May the brain quote this, only summarise it, or keep it to its owner?',
  instructions:
    'This item was shared with the whole company and is about to be taken into the company brain, whose wiki pages any colleague can read and quote. At which level may its content be passed on to colleagues? Judge what the text contains, not who wrote it.',
  choices: ['shared', 'abstract', 'private'],
  criteria: {
    shared: 'Work content meant for colleagues — plans, decisions, project facts, product or customer information, processes, published pages. Fine to quote as written.',
    abstract:
      'Work content that also carries personal or sensitive specifics (health, family, salaries, a named person’s performance, credentials, private contact details): only its gist may be passed on, never the specifics.',
    private: 'Personal content that only happens to be shared — a diary entry, private notes, personal matters with no work purpose: not to be passed on at all.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (item) =>
    JSON.stringify({
      kind: `${item.sourceModule}.${item.sourceKind}`,
      title: item.title,
      text: item.text.length > META_LEVEL_STATE_CHARS ? `${item.text.slice(0, META_LEVEL_STATE_CHARS)}\n…(truncated)` : item.text,
    }),
  // The log keeps which item and version, never its text.
  logInput: (item) => ({
    source: `${item.sourceModule}/${item.sourceKind}/${item.sourceId}`,
    version: item.version,
    title: item.title,
    textChars: item.text.length,
  }),
})

// ─── documents ───────────────────────────────────────────────────────────────
//
// A Memory document is a Markdown file in Drive, and Drive reports it to the brain as that file
// (modules/drive/brain-report.ts, audience from its grants). Memory reported it a second time until
// 2026-12-10 — every document reached the graph and the wiki twice (cost, duplicate pages). Memory
// now reports no document; the backfill only withdraws what it reported before (migration 0267
// already did so once on upgrade).

const documentKey = (driveFileId: string) => ({ sourceModule: MODULE, sourceKind: 'document', sourceId: driveFileId })

export function memoryDocumentDeleted(driveFileId: string, version = Date.now()): BrainItemReport {
  return { op: 'delete', key: documentKey(driveFileId), version }
}

/** Sends reports through the kernel's intake (loaded on first use, so importing this never opens the DB). */
export async function reportMemoryToBrain(reports: BrainItemReport | BrainItemReport[]): Promise<void> {
  const { reportToBrain } = await import('$lib/server/brain/intake/port')
  await reportToBrain(reports)
}

// ─── projects ────────────────────────────────────────────────────────────────

export type MemoryProjectSnapshot = {
  id: string
  ownerId: string
  label: string
  projectStatus: string
  targetDate: Date | null
  updatedAt: Date
}

const projectKey = (id: string) => ({ sourceModule: MODULE, sourceKind: 'project', sourceId: id })

/** A company project as an item: its name, status and deadline (structure, no model). */
export function memoryProjectItem(p: MemoryProjectSnapshot): BrainItem {
  const lines = [`# ${p.label}`, '', `Status: ${p.projectStatus}`]
  if (p.targetDate) lines.push(`Deadline: ${p.targetDate.toISOString().slice(0, 10)}`)
  return {
    ...projectKey(p.id),
    version: p.updatedAt.getTime(),
    ownerUserId: p.ownerId,
    audience: { kind: 'company' },
    title: p.label,
    text: lines.join('\n'),
    occurredAt: p.updatedAt,
    ref: `/m/memory/projects/${p.id}`,
    entityHints: { projectId: p.id },
  }
}

/**
 * The reports that bring the intake in line with `current` (what is company-visible now):
 * an upsert for every new or changed one, a delete for every one that left. A delete is versioned
 * just past what the intake holds, so the item's next real change (a later updated_at) revives it.
 */
export function reconcileReports<T extends { id: string; updatedAt: Date }>(
  current: readonly T[],
  inIntake: ReadonlyMap<string, number>,
  toReport: (row: T) => BrainItemReport,
  deleted: (id: string, version: number) => BrainItemReport,
): BrainItemReport[] {
  const reports: BrainItemReport[] = []
  const seen = new Set<string>()
  for (const row of current) {
    seen.add(row.id)
    if (inIntake.get(row.id) !== row.updatedAt.getTime()) reports.push(toReport(row))
  }
  for (const [id, version] of inIntake) if (!seen.has(id)) reports.push(deleted(id, version + 1))
  return reports
}

/** The company-visible projects now (live: canonical_entity over the intake's admin handle). */
async function companyProjects(db: AppDatabase): Promise<MemoryProjectSnapshot[]> {
  const { and, eq, isNotNull, ne } = await import('drizzle-orm')
  const { canonicalEntity } = await import('$lib/server/db/schema')
  const rows = await db
    .select({
      id: canonicalEntity.id,
      ownerId: canonicalEntity.userId,
      label: canonicalEntity.label,
      projectStatus: canonicalEntity.projectStatus,
      targetDate: canonicalEntity.targetDate,
      updatedAt: canonicalEntity.updatedAt,
    })
    .from(canonicalEntity)
    .where(
      and(
        eq(canonicalEntity.visibility, 'company'),
        isNotNull(canonicalEntity.projectStatus),
        ne(canonicalEntity.projectStatus, 'dismissed'),
      ),
    )
  return rows.map((r) => ({ ...r, projectStatus: r.projectStatus! }))
}

/** One reconcile of the company projects against the intake; returns how many reports it sent. */
export async function reconcileMemoryProjects(db?: AppDatabase): Promise<number> {
  const { brainIntakeDb, reportToBrain } = await import('$lib/server/brain/intake/port')
  const { liveSourceVersions } = await import('$lib/server/brain/intake/store')
  const handle = db ?? (await brainIntakeDb())
  const reports = reconcileReports(
    await companyProjects(handle),
    await liveSourceVersions(handle, MODULE, 'project'),
    (p) => ({ op: 'upsert', item: memoryProjectItem(p) }),
    (id, version) => ({ op: 'delete', key: projectKey(id), version }),
  )
  if (reports.length > 0) await reportToBrain(reports, handle)
  return reports.length
}

// ─── backfill ────────────────────────────────────────────────────────────────

/** Withdraws every document Memory reported before (see above) and reconciles every company project; returns how many reports were sent. */
export async function backfillMemory(db?: AppDatabase): Promise<{ documents: number; projects: number }> {
  const { brainIntakeDb, reportToBrain } = await import('$lib/server/brain/intake/port')
  const { liveSourceVersions } = await import('$lib/server/brain/intake/store')
  const handle = db ?? (await brainIntakeDb())
  const reports = [...(await liveSourceVersions(handle, MODULE, 'document'))].map(([id, version]) => memoryDocumentDeleted(id, version + 1))
  if (reports.length > 0) await reportToBrain(reports, handle)
  return { documents: reports.length, projects: await reconcileMemoryProjects(handle) }
}
