import { describe, expect, it } from 'vitest'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'
import { brainWikiContradicts, WIKI_CONTRADICTS_SECTION_CHARS, WIKI_CONTRADICTS_STATE_CHARS } from './decision-kinds'

const item = (text: string) =>
  ({ id: 'i1', sourceModule: 'drive', sourceKind: 'document', sourceId: 'd1', version: 1, title: 'Lead plan', text }) as unknown as BrainQueueItem

describe('brain.wiki_contradicts', () => {
  const batch = brainWikiContradicts.batch!

  it('caps the item text in the shared state, so a long document fits one Clef request', () => {
    const state = JSON.parse(batch.state({ item: item('x'.repeat(20_000)), slug: 'company', anchor: 'customers', heading: 'Customers', text: '' }))
    expect(state.text.length).toBeLessThanOrEqual(WIKI_CONTRADICTS_STATE_CHARS + 20)
    expect(state.text).toContain('…(truncated)')
  })

  it('caps each section text in its question', () => {
    const q = batch.question({ item: item('a'), slug: 'company', anchor: 'customers', heading: 'Customers', text: 'y'.repeat(10_000) })
    expect(q.length).toBeLessThanOrEqual(WIKI_CONTRADICTS_SECTION_CHARS + 100)
    expect(q).toContain('…(truncated)')
  })

  it('keeps short section texts whole', () => {
    const q = batch.question({ item: item('a'), slug: 'company', anchor: 'customers', heading: 'Customers', text: 'Target group: 2–5-person teams.' })
    expect(q).toBe('Section "Customers" of [[company]]:\nTarget group: 2–5-person teams.')
  })

  it('keeps the closed set consistent / supersedes / disputes', () => {
    expect(brainWikiContradicts.choices).toEqual(['consistent', 'supersedes', 'disputes'])
  })
})
