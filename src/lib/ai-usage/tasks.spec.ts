import { describe, expect, it } from 'vitest'
import {
  AI_PRODUCT_IDS,
  AI_PRODUCTS,
  AI_REASONING_LEVELS,
  AI_TASK_IDS,
  AI_TASKS,
  aiTaskOperation,
  aiTaskReasoning,
  isAiTaskId,
} from './tasks'

describe('AI task catalog', () => {
  it('lists every AI-enabled product, in one order', () => {
    expect(AI_PRODUCT_IDS).toEqual([
      'assistant',
      'coworkers',
      'memory',
      'brain',
      'decisions',
      'calls',
      'recap',
      'contacts',
      'calendar',
      'handover',
      'repos',
      'branding',
      'website',
      'seo',
      'drive',
      'contribute',
      'email',
      'speech',
      'support',
      'setup',
    ])
    for (const id of AI_PRODUCT_IDS) {
      expect(AI_PRODUCTS[id].label).not.toBe('')
      expect(AI_PRODUCTS[id].description).not.toBe('')
    }
  })

  it('gives every task a known product, a label and the product as its id prefix', () => {
    for (const id of AI_TASK_IDS) {
      const task = AI_TASKS[id]
      expect(AI_PRODUCT_IDS).toContain(task.product)
      expect(task.label).not.toBe('')
      expect(id.startsWith(`${task.product}.`)).toBe(true)
    }
  })

  it('keeps the operation segment the cost log used before tasks existed', () => {
    expect(aiTaskOperation('memory.enrich_thought_bundle')).toBe('enrich_thought_bundle')
    expect(aiTaskOperation('brain.retrieval_rerank')).toBe('retrieval_rerank')
    expect(aiTaskOperation('assistant.turn')).toBe('durable_agent')
    expect(aiTaskOperation('coworkers.turn')).toBe('durable_agent')
    expect(aiTaskOperation('website.page_audience')).toBe('website_page_audience')
    // Make a wish's calls (modules/contribute: judge.ts, share/scrub.ts) name these tasks.
    expect(aiTaskOperation('contribute.judge')).toBe('contribute_judge')
    expect(aiTaskOperation('contribute.scrub')).toBe('contribute_scrub')
    expect(aiTaskOperation('branding.extract')).toBe('brand_extract')
    // The GitHub repos module's summaries (its own spec cannot read the core's catalog).
    expect(aiTaskOperation('repos.summary')).toBe('repos_summary')
    // calls that never named themselves logged as llm.chat.chat.*
    expect(aiTaskOperation('memory.split_capture')).toBe('chat')
  })

  it('every task declares how much its chat calls may think', () => {
    for (const id of AI_TASK_IDS) expect(AI_REASONING_LEVELS).toContain(aiTaskReasoning(id))
  })

  it('structured, closed-shape tasks do not think (reasoning is billed as output)', () => {
    for (const id of [
      'brain.entity_extraction',
      'brain.relation_extraction',
      'memory.enrich_thought_bundle',
      'memory.split_capture',
      'memory.project_identity',
      'brain.retrieval_rerank',
      'assistant.title',
      'assistant.compaction',
      'calendar.mail_proposal',
      'email.mail_triage',
      'contribute.scrub',
    ] as const) {
      expect(aiTaskReasoning(id), id).toBe('none')
    }
  })

  it('agents and free writing think a little', () => {
    for (const id of ['assistant.turn', 'coworkers.turn', 'brain.wiki_compile', 'email.mail_reply', 'recap.daily', 'support.answer'] as const) {
      expect(aiTaskReasoning(id), id).toBe('low')
    }
  })

  it('thinks at the model default only where a task is chosen for it, with its reason next to it', () => {
    expect(AI_TASK_IDS.filter((id) => aiTaskReasoning(id) === 'model-default')).toEqual(['website.app_diagnose'])
  })

  it('knows its own ids only', () => {
    expect(isAiTaskId('speech.stt')).toBe(true)
    expect(isAiTaskId('speech.nope')).toBe(false)
    expect(isAiTaskId('toString')).toBe(false)
  })
})
