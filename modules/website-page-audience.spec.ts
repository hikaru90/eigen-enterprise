import { describe, expect, it, vi } from 'vitest'
import { decide } from '$lib/server/decisions/decide'
import { inMemoryDecisionStore } from '$lib/server/decisions/store'
import { LlmNotConfiguredError } from '$lib/server/llm/errors'
import { KernelError } from '$lib/kernel/errors'
import { websitePageAudience } from './decision-kinds'

/**
 * website.page_audience in shadow, with the core's decide() and its decision log. Website left for its
 * own repo (hikaru90/ee-mod-website, modules.lock.json): its guard (shadowedAudienceClassifier) is
 * covered there (page-audience.spec.ts); live, it asks through ctx.decisions with exactly these
 * options (requestedBy, the chat judge as the current judge). This spec keeps the core's half: the
 * kind from the core's catalog, decide() and what its log keeps.
 */

type PageDraft = { slug: string; title: string; body: string; kind: 'page' | 'doc'; visibility: 'public' | 'private' }

const pitchDeck: PageDraft = {
  slug: 'pitch-deck',
  title: 'Seed pitch deck',
  body: '# Seed round\n\nWe raise €1.5M at a €8M pre-money valuation. Burn: €40k/month.',
  kind: 'doc',
  visibility: 'private',
}

/** The options the website's guard passes (its page-audience.ts): the chat judge is the current judge. */
const asTheGuardAsks = (current: () => Promise<'public_website' | 'internal_document'>) => ({ requestedBy: 'u1', judge: { current } })

describe('website.page_audience in shadow (CB2), through the core’s decide()', () => {
  const jev = (choice: 'public_website' | 'internal_document', confidence: number) =>
    vi.fn(async () => ({
      model: 'typesafe/jev-1.13-20260917',
      answers: { decision: { choice, confidence, distribution: { public_website: 1 - confidence, internal_document: confidence } } },
      costUsd: 0.000014,
      durationMs: 300,
    }))

  it('the chat judge’s verdict is used; Jev’s answer is logged next to it, never the page body', async () => {
    const store = inMemoryDecisionStore()
    const ask = jev('public_website', 0.8)
    const result = await decide(websitePageAudience, pitchDeck as never, asTheGuardAsks(async () => 'internal_document') as never, { ask, store })
    expect(result).toMatchObject({ outcome: 'decided', choice: 'internal_document', source: 'current_judge' })
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', task: 'decisions.judge', kindId: 'website.page_audience', state: websitePageAudience.state(pitchDeck as never) }),
    )
    expect(store.rows()[0]).toMatchObject({
      kind: 'website.page_audience',
      status: 'shadow',
      judgeChoice: 'internal_document',
      jevChoice: 'public_website',
      usedSource: 'current_judge',
      requestedBy: 'u1',
      input: { slug: 'pitch-deck', title: 'Seed pitch deck', kind: 'doc', visibility: 'private', bodyChars: pitchDeck.body.length },
    })
    // The page body (an internal document) is never kept in the log.
    expect(JSON.stringify(store.rows())).not.toContain('pre-money')
  })

  it('a Jev failure leaves the chat judge’s verdict in force', async () => {
    const store = inMemoryDecisionStore()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ask = vi.fn(async () => Promise.reject(new LlmNotConfiguredError('no decision slot')))
    const result = await decide(websitePageAudience, pitchDeck as never, asTheGuardAsks(async () => 'public_website') as never, { ask, store })
    expect(result).toMatchObject({ outcome: 'decided', choice: 'public_website', source: 'current_judge' })
    expect(store.rows()[0]).toMatchObject({ jevError: expect.stringContaining('no decision slot'), usedSource: 'current_judge' })
    error.mockRestore()
  })

  it('a chat judge failure stays the failure', async () => {
    const store = inMemoryDecisionStore()
    const current = async (): Promise<never> => Promise.reject(new KernelError('not_configured', 'no AI provider'))
    await expect(decide(websitePageAudience, pitchDeck as never, asTheGuardAsks(current) as never, { ask: jev('public_website', 1), store })).rejects.toMatchObject({
      code: 'not_configured',
    })
  })
})
