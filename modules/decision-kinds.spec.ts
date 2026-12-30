import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lockedBundleDir, readModulesLock } from '../scripts/modules-lock-file.mjs'
import { readModulesNext } from '../scripts/modules-lock-file.mjs'
import { KERNEL_DATE_TOOL_NAMES } from '$lib/kernel/date-tools'
import { officialManifestsFromSource } from '$lib/module-host/source'
import { brainWikiContradicts, brainWikiDeservesPage, brainWikiFileWorthy, brainWikiGap, brainWikiNewPage, brainWikiSourcePage, brainWikiTouches } from '$lib/server/brain/wiki/decision-kinds'
import { DECISION_STATUSES } from '$lib/server/db/decisions.schema'
import { CALENDAR_DECISION_KINDS } from './locked-decision-kinds/calendar'
import { COWORKER_EVENT_MINE_DEF, COWORKER_EVENT_TELL_DEF, COWORKER_PROCEDURE_CLEAN_DEF, COWORKER_PROCEDURE_SAME_DEF, COWORKER_PROCEDURE_WORTH_DEF, COWORKER_REPLY_DUE_DEF } from './locked-decision-kinds/coworkers'
import { coworkerEventMine, coworkerEventTell, coworkerProcedureClean, coworkerProcedureSame, coworkerProcedureWorth, coworkerReplyDue, DECISION_KINDS, DRIVE_FOLDER_FIT, tracesTraceValue, websitePageAudience } from './decision-kinds'
import { driveFolderFit } from './locked-decision-kinds/drive'
import { SEARCH_CONSOLE_DECISION_KINDS } from './locked-decision-kinds/search-console'
import { moduleManifests } from './index'
import { brainMetaLevel } from '../src/lib/core-modules/memory/brain-report'
import { brainEntitySame } from '$lib/server/brain/graph/decision-kinds'
import { memoryThoughtEditIntent } from '$lib/server/capture/thought-edit-intent'
import { memoryInputRoute } from '../src/lib/core-modules/memory/input-route'
import { memoryWorthKeeping } from '../src/lib/core-modules/memory/proactive-capture'
import { assistantSkillApplies } from '../src/lib/core-modules/assistant/skill-applies'
import { memorySaidByPerson } from '../src/lib/core-modules/memory/said-by-person'
import { TRACE_VALUE_DEF } from './locked-decision-kinds/traces'
import { BRAND_DECISION_KINDS } from './locked-decision-kinds/brand'
import { CALLS_DECISION_SPECS } from './locked-decision-kinds/calls'
import { websitePageAudience as WEBSITE_PAGE_AUDIENCE_DEF } from './locked-decision-kinds/website'
import { MESSAGE_AREA, SUPPORT_DECISION_KINDS } from './locked-decision-kinds/support'
import { criteriaFor } from '$lib/server/decisions/kind'
import { supportMessageArea } from './decision-kinds'

/** The text a decision kind is asked with (what Clef reads): its copy must be the bundle's own. */
type KindText = { id: string; title: string; instructions: string; criteria: Record<string, string>; choices: readonly string[] }

/**
 * The static text of a copy's string and template literals (comments stripped, `${…}` holes split
 * out), long enough to be its own: what the module's bundle must hold verbatim. Composed and
 * generated texts (a shared setting sentence, one criterion per hour) are checked by their parts.
 */
function literalTexts(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^import .*$/gm, '')
  const out: string[] = []
  // A small scanner: string literals, and template literals with their (nested) `${…}` holes as code.
  const holes: number[] = [] // brace depth at which each open hole returns to its template
  let depth = 0
  let i = 0
  const template = () => {
    let text = ''
    for (i++; i < code.length; i++) {
      const c = code[i]
      if (c === '\\') text += c + code[++i]
      else if (c === '`') return void out.push(text)
      else if (c === '$' && code[i + 1] === '{') {
        out.push(text)
        holes.push(depth++)
        i++
        return
      } else text += c
    }
  }
  for (; i < code.length; i++) {
    const c = code[i]
    if (c === "'" || c === '"') {
      let text = ''
      for (i++; i < code.length && code[i] !== c; i++) text += code[i] === '\\' ? code[i] + code[++i] : code[i]
      out.push(text)
    } else if (c === '`') template()
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (holes.length && holes[holes.length - 1] === depth) {
        holes.pop()
        i-- // re-enter the template after the hole, as if at its backtick
        i++
        let text = ''
        for (i++; i < code.length; i++) {
          const t = code[i]
          if (t === '\\') text += t + code[++i]
          else if (t === '`') break
          else if (t === '$' && code[i + 1] === '{') {
            holes.push(depth++)
            i++
            break
          } else text += t
        }
        out.push(text)
      }
    }
  }
  return out.map((t) => t.trim()).filter((t) => t.length >= 12 && /[a-z]{3}/i.test(t))
}

/** Whether the bundle's source holds `text` (escapes as written) as it is written there: in a template literal or a double-quoted string. */
function bundleHas(bundle: string, text: string): boolean {
  const unquoted = text.replace(/\\'/g, "'")
  return bundle.includes(unquoted) || bundle.includes(unquoted.replace(/"/g, '\\"'))
}

/** Each module that left for its own repo and decides: the core's copies of its kinds (modules/locked-decision-kinds/). */
const LOCKED_KIND_COPIES: Record<string, readonly KindText[]> = {
  // traces 2.0 decides nothing (traces stay private, hubs/w3: no trace leaves the box to classify);
  // the catalog keeps traces.trace_value so decisions already logged with it still read.
  brand: BRAND_DECISION_KINDS,
  calendar: CALENDAR_DECISION_KINDS,
  calls: CALLS_DECISION_SPECS,
  coworkers: [COWORKER_EVENT_MINE_DEF, COWORKER_EVENT_TELL_DEF, COWORKER_PROCEDURE_CLEAN_DEF, COWORKER_PROCEDURE_SAME_DEF, COWORKER_PROCEDURE_WORTH_DEF, COWORKER_REPLY_DUE_DEF],
  drive: [driveFolderFit],
  website: [WEBSITE_PAGE_AUDIENCE_DEF],
  'search-console': SEARCH_CONSOLE_DECISION_KINDS,
  support: [...SUPPORT_DECISION_KINDS, MESSAGE_AREA],
}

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

  it('declares the co-workers’ event_mine kind: yes/no, enforced — asked only where an admin switched a source on', () => {
    expect(DECISION_KINDS.get('coworkers.event_mine')).toBe(coworkerEventMine)
    expect(coworkerEventMine).toMatchObject({ id: COWORKER_EVENT_MINE_DEF.id, module: 'coworkers' })
    expect(coworkerEventMine.status).toBe('enforced')
    expect(coworkerEventMine.choices).toEqual(['yes', 'no'])
    expect(coworkerEventMine.lowConfidence).toBe(0)
  })

  it('declares the co-workers’ event_tell kind: now | later | not_at_all, enforced', () => {
    expect(DECISION_KINDS.get('coworkers.event_tell')).toBe(coworkerEventTell)
    expect(coworkerEventTell).toMatchObject({ id: COWORKER_EVENT_TELL_DEF.id, module: 'coworkers', status: 'enforced' })
    expect(coworkerEventTell.choices).toEqual(['now', 'later', 'not_at_all'])
  })

  it('declares the co-workers’ procedure kinds, all enforced: the same kind of job, worth keeping, free of personal data', () => {
    expect(DECISION_KINDS.get('coworkers.procedure_same')).toBe(coworkerProcedureSame)
    expect(DECISION_KINDS.get('coworkers.procedure_worth')).toBe(coworkerProcedureWorth)
    expect(DECISION_KINDS.get('coworkers.procedure_clean')).toBe(coworkerProcedureClean)
    for (const k of [coworkerProcedureSame, coworkerProcedureWorth, coworkerProcedureClean]) expect(k).toMatchObject({ module: 'coworkers', status: 'enforced', lowConfidence: 0 })
    expect(coworkerProcedureSame.batch).toBeDefined()
    expect(coworkerProcedureWorth.choices).toEqual(['keep', 'not_worth', 'outside_orders'])
    expect(coworkerProcedureClean.choices).toEqual(['clean', 'not_clean'])
  })

  it('declares the co-workers’ reply_due kind (wish 7232634b): reply/no_reply, enforced — a message that asks nothing gets no reply', () => {
    expect(DECISION_KINDS.get('coworkers.reply_due')).toBe(coworkerReplyDue)
    expect(coworkerReplyDue).toMatchObject({ id: COWORKER_REPLY_DUE_DEF.id, module: 'coworkers', status: 'enforced', lowConfidence: 0 })
    expect(coworkerReplyDue.choices).toEqual(['reply', 'no_reply'])
  })

  it('declares Memory’s input_route kind: the one door’s closed set', () => {
    expect(DECISION_KINDS.get('memory.input_route')).toBe(memoryInputRoute)
  })

  it('declares Memory’s thought_edit_intent kind: what a change request does to a note, enforced', () => {
    expect(DECISION_KINDS.get('memory.thought_edit_intent')).toBe(memoryThoughtEditIntent)
    expect(memoryThoughtEditIntent.status).toBe('enforced')
    expect(DECISION_KINDS.get('memory.handover_status')).toBeUndefined()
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
    expect(DECISION_KINDS.get('memory.said_by_person')).toBe(memorySaidByPerson)
  })

  it('declares the assistant’s skill_applies kind: applies | does_not_apply per always-skill, enforced, a batch kind on its own AI task', () => {
    expect(DECISION_KINDS.get('assistant.skill_applies')).toBe(assistantSkillApplies)
    expect(assistantSkillApplies).toMatchObject({ status: 'enforced', task: 'assistant.skill_match', choices: ['applies', 'does_not_apply'] })
    expect(assistantSkillApplies.batch).toBeDefined()
  })

  it('declares the traces trace_value kind (T1b): usage_meta | personal_or_content, enforced', () => {
    expect(DECISION_KINDS.get('traces.trace_value')).toBe(tracesTraceValue)
    // Made from the module's own spec (traces is on the SDK).
    expect(tracesTraceValue).toMatchObject({ id: TRACE_VALUE_DEF.id, choices: ['usage_meta', 'personal_or_content'], status: 'enforced' })
  })

  it('declares the SEO kinds (suggest_subpages, keyword_plan): enforced, never acting on a guess', () => {
    for (const spec of SEARCH_CONSOLE_DECISION_KINDS) {
      expect(DECISION_KINDS.get(spec.id)).toMatchObject({ id: spec.id, module: 'search_console', status: 'enforced', lowConfidence: 0, choices: [...spec.choices] })
    }
  })

  it('declares support’s kinds (plan/phase-support.md §2), all enforced (no current judge to shadow), from the core’s copy', () => {
    for (const spec of SUPPORT_DECISION_KINDS) {
      expect(DECISION_KINDS.get(spec.id)).toMatchObject({ id: spec.id, module: 'support', choices: [...spec.choices], status: 'enforced', lowConfidence: 0 })
    }
    expect(DECISION_KINDS.get('support.message_area')).toBe(supportMessageArea)
  })

  it('support.message_area offers the company’s own areas per call: only those may be answered, keyed by the area', () => {
    expect(supportMessageArea).toMatchObject({ id: MESSAGE_AREA.id, choices: [], status: 'enforced' })
    const input = { conversationId: 'c1', messageId: 'm1', text: 'my invoice is wrong', history: [], areas: ['Billing', 'Shipping'] }
    expect(criteriaFor(supportMessageArea, input)).toEqual({ Billing: 'The message is about Billing.', Shipping: 'The message is about Shipping.' })
    // The log keeps ids only, never the visitor's text or the areas' criteria.
    expect(supportMessageArea.logInput(input)).toEqual({ conversationId: 'c1', messageId: 'm1' })
    expect(() => criteriaFor(supportMessageArea, { ...input, areas: ['Billing'] })).toThrow(/at least two/)
    expect(() => criteriaFor(supportMessageArea, { ...input, areas: ['Billing', 'Billing'] })).toThrow(/repeats/)
  })

  for (const [id, kinds] of Object.entries(LOCKED_KIND_COPIES)) {
    it(`the core's copy of ${id}'s kinds (modules/locked-decision-kinds/${id}.ts) is what the locked ${id} bundle decides with`, () => {
      // The module left for its own repo (modules.lock.json): its bundle is the source of truth.
      const entry = readModulesLock().find((e: { id: string }) => e.id === id)
      expect(entry, `${id} is pinned in modules.lock.json`).toBeDefined()
      const bundle = readFileSync(join(lockedBundleDir(entry!), 'server.mjs'), 'utf8')
      expect(kinds.length).toBeGreaterThan(0)
      for (const kind of kinds) {
        expect(bundle).toContain(JSON.stringify(kind.id))
      }
      // Every text the copy asks with (titles, instructions, criteria, the state it writes) is the bundle's own.
      const texts = literalTexts(readFileSync(new URL(`./locked-decision-kinds/${id}.ts`, import.meta.url), 'utf8'))
      expect(texts.length).toBeGreaterThan(kinds.length)
      for (const text of texts) expect(bundleHas(bundle, text), `${id}: ${text.slice(0, 80)}`).toBe(true)
    })
  }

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
    // business-ledger has no pinned release yet (modules.next.json), so no manifest to read: its kinds are `invoices.*`.
    const next = Object.hasOwn(readModulesNext(), 'business-ledger') ? ['invoices'] : []
    // The kernel's own: the described dates (date-tools.ts).
    const kernelNamespaces = KERNEL_DATE_TOOL_NAMES.map((n) => n.split('.')[0])
    const moduleIds = new Set([...manifests.flatMap((m) => [m.id, ...(m.toolNamespaces ?? [])]), ...next, ...kernelNamespaces])
    for (const kind of kinds) {
      expect(DECISION_STATUSES).toContain(kind.status)
      expect(moduleIds.has(kind.module), `${kind.id}: module ${kind.module}`).toBe(true)
    }
  })
})
