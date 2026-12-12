import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lockedBundleDir, readModulesLock } from '../scripts/modules-lock-file.mjs'
import { officialManifestsFromSource } from '$lib/module-host/source'
import { brainWikiContradicts, brainWikiDeservesPage, brainWikiFileWorthy, brainWikiGap, brainWikiNewPage, brainWikiSourcePage, brainWikiTouches } from '$lib/server/brain/wiki/decision-kinds'
import { DECISION_STATUSES } from '$lib/server/db/decisions.schema'
import { CALENDAR_DECISION_KINDS } from './calendar/decision-kinds'
import { COWORKER_EVENT_MINE_DEF } from './coworkers/decision-kinds'
import { coworkerEventMine, DECISION_KINDS, DRIVE_FOLDER_FIT, tracesTraceValue, websitePageAudience } from './decision-kinds'
import { driveFolderFit } from './drive/decision-kinds'
import { moduleManifests } from './index'
import { brainMetaLevel } from '../src/lib/core-modules/memory/brain-report'
import { brainEntitySame } from '$lib/server/brain/graph/decision-kinds'
import { memoryHandoverStatus } from '../src/lib/core-modules/memory/decision-kinds'
import { memoryInputRoute } from '../src/lib/core-modules/memory/input-route'
import { memoryWorthKeeping } from '../src/lib/core-modules/memory/proactive-capture'
import { TRACE_VALUE_DEF } from './locked-decision-kinds'

describe('the decision kinds catalog', () => {
  it('declares the calendar’s event_parse kinds (wish baf740d2), all enforced, made from the module’s specs (calendar is on the SDK)', () => {
    for (const spec of CALENDAR_DECISION_KINDS) {
      const kind = DECISION_KINDS.get(spec.id)
      expect(kind).toMatchObject({ id: spec.id, module: 'calendar', choices: [...spec.choices], status: 'enforced', task: 'calendar.event_parse' })
      expect(Boolean(kind?.batch)).toBe(Boolean((spec as { batch?: unknown }).batch))
    }
  })

  it('declares the website’s page-audience kind, in shadow', () => {
    expect(DECISION_KINDS.get('website.page_audience')).toBe(websitePageAudience)
    expect(websitePageAudience.status).toBe('shadow')
  })

  it('declares the co-workers’ event_mine kind (C7): yes/no, in shadow with no current judge — log, don’t act', () => {
    expect(DECISION_KINDS.get('coworkers.event_mine')).toBe(coworkerEventMine)
    expect(coworkerEventMine).toMatchObject({ id: COWORKER_EVENT_MINE_DEF.id, module: 'coworkers' })
    expect(coworkerEventMine.status).toBe('shadow')
    expect(coworkerEventMine.choices).toEqual(['yes', 'no'])
    expect(coworkerEventMine.lowConfidence).toBe(0)
  })

  it('declares Memory’s input_route kind: the one door’s closed set', () => {
    expect(DECISION_KINDS.get('memory.input_route')).toBe(memoryInputRoute)
  })

  it('declares Memory’s handover_status kind: three statuses, enforced, asking the owner when unsure', () => {
    expect(DECISION_KINDS.get('memory.handover_status')).toBe(memoryHandoverStatus)
    expect(memoryHandoverStatus.status).toBe('enforced')
    expect(memoryHandoverStatus.choices).toEqual(['decision_needed', 'in_progress', 'for_info'])
  })

  it('declares Drive’s folder_fit kind: fits | does_not_fit per folder, enforced, a batch kind on its own AI task', () => {
    expect(DECISION_KINDS.get('drive.folder_fit')).toBe(DRIVE_FOLDER_FIT)
    expect(driveFolderFit.status).toBe('enforced')
    expect(driveFolderFit.choices).toEqual(['fits', 'does_not_fit'])
    expect(driveFolderFit.batch).toBeDefined()
    expect(driveFolderFit.task).toBe('drive.folder_suggest')
  })

  it('declares Memory’s worth_keeping kind (proactive memory): keep | skip, enforced', () => {
    expect(DECISION_KINDS.get('memory.worth_keeping')).toBe(memoryWorthKeeping)
  })

  it('declares the traces trace_value kind (T1b): usage_meta | personal_or_content, enforced', () => {
    expect(DECISION_KINDS.get('traces.trace_value')).toBe(tracesTraceValue)
    // Made from the module's own spec (traces is on the SDK).
    expect(tracesTraceValue).toMatchObject({ id: TRACE_VALUE_DEF.id, choices: ['usage_meta', 'personal_or_content'], status: 'enforced' })
  })

  it("the core's copy of traces' kind (locked-decision-kinds.ts) is the spec the locked traces bundle decides with", () => {
    // traces left for its own repo (modules.lock.json): its bundle is the source of truth.
    const entry = readModulesLock().find((e: { id: string }) => e.id === 'traces')!
    const bundle = readFileSync(join(lockedBundleDir(entry), 'server.mjs'), 'utf8')
    for (const text of [TRACE_VALUE_DEF.id, TRACE_VALUE_DEF.title, TRACE_VALUE_DEF.instructions, ...Object.values(TRACE_VALUE_DEF.criteria)])
      expect(bundle, text.slice(0, 60)).toContain(JSON.stringify(text))
    expect(bundle).toContain(`${JSON.stringify(TRACE_VALUE_DEF.choices).replace(/,/g, ', ')}`)
  })

  it('declares the brain’s meta_level kind (W1): shared | abstract | private, in shadow, owned by Memory’s brain namespace', () => {
    expect(DECISION_KINDS.get('brain.meta_level')).toBe(brainMetaLevel)
    expect(brainMetaLevel.status).toBe('shadow')
    expect(brainMetaLevel.choices).toEqual(['shared', 'abstract', 'private'])
    expect(brainMetaLevel.lowConfidence).toBe(0)
  })

  it('declares the wiki compiler’s kinds (W3): touches, new page, source page, contradicts — shadow, in the brain namespace', () => {
    expect(DECISION_KINDS.get('brain.wiki_touches')).toBe(brainWikiTouches)
    expect(DECISION_KINDS.get('brain.wiki_new_page')).toBe(brainWikiNewPage)
    expect(DECISION_KINDS.get('brain.wiki_source_page')).toBe(brainWikiSourcePage)
    expect(DECISION_KINDS.get('brain.wiki_contradicts')).toBe(brainWikiContradicts)
    // The nightly lint's kinds (W5): shadow, acted on like the compiler's.
    expect(DECISION_KINDS.get('brain.wiki_deserves_page')).toBe(brainWikiDeservesPage)
    expect(DECISION_KINDS.get('brain.wiki_gap')).toBe(brainWikiGap)
    expect(brainWikiGap.choices).toEqual(['owner', 'outcome', 'status', 'none'])
    for (const k of [brainWikiDeservesPage, brainWikiGap]) expect(k.status).toBe('shadow')
    // Filing answers back (W4): yes | no, shadow, acted on like the rest.
    expect(DECISION_KINDS.get('brain.wiki_file_worthy')).toBe(brainWikiFileWorthy)
    expect(brainWikiFileWorthy.choices).toEqual(['yes', 'no'])
    expect(brainWikiFileWorthy.status).toBe('shadow')
    for (const k of [brainWikiTouches, brainWikiNewPage, brainWikiSourcePage, brainWikiContradicts]) expect(k.status).toBe('shadow')
    expect(brainWikiNewPage.choices).toEqual(['project', 'outcome', 'stakeholder', 'topic', 'product', 'glossary', 'none'])
    expect(brainWikiTouches.batch).toBeDefined()
    expect(brainWikiContradicts.choices).toEqual(['consistent', 'supersedes', 'disputes'])
  })

  it('declares the company graph’s entity_same kind (W2): same | different, shadow (acted on: the graph is in shadow), never asks', () => {
    expect(DECISION_KINDS.get('brain.entity_same')).toBe(brainEntitySame)
    expect(brainEntitySame.status).toBe('shadow')
    expect(brainEntitySame.choices).toEqual(['same', 'different'])
    expect(brainEntitySame.lowConfidence).toBe(0)
  })

  it('every kind has a unique id, a status of shadow or enforced, and belongs to a registered module (or a tool namespace one owns)', async () => {
    const kinds = DECISION_KINDS.list()
    expect(new Set(kinds.map((k) => k.id)).size).toBe(kinds.length)
    // Official modules (traces …) load from their bundles; their manifests come from source here.
    const manifests = [...moduleManifests, ...(await officialManifestsFromSource())]
    const moduleIds = new Set(manifests.flatMap((m) => [m.id, ...(m.toolNamespaces ?? [])]))
    for (const kind of kinds) {
      expect(DECISION_STATUSES).toContain(kind.status)
      expect(moduleIds.has(kind.module), `${kind.id}: module ${kind.module}`).toBe(true)
    }
  })
})
