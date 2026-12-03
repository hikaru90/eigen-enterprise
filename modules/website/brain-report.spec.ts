import { describe, expect, it } from 'vitest'
import type { BrainItemReport } from '$lib/server/brain/intake/types'
import { parseBrainItemReport } from '$lib/server/brain/intake/types'
import { websiteManifest } from './manifest'
import { InMemoryWebsiteStore } from './store'
import { WEBSITE_BRAIN_KINDS, websitePageReport, withBrainReports } from './brain-report'

/** The website's reports to the brain (plan/phase-brain-wiki.md W1): published pages only, company audience. */
describe('website → brain reports', () => {
  it('the manifest declares the kinds it reports', () => {
    expect(websiteManifest.brain).toEqual({ kinds: [...WEBSITE_BRAIN_KINDS] })
  })

  it('reports a published page with company audience, a draft never, and unpublish/delete as deletes', async () => {
    const sent: BrainItemReport[] = []
    const store = withBrainReports(new InMemoryWebsiteStore(), async (r) => {
      sent.push(...(Array.isArray(r) ? r : [r]))
    })
    const draft = await store.createPage({ slug: 'about', title: 'About', body: 'We build.' })
    expect(sent.at(-1)).toEqual({ op: 'delete', key: { sourceModule: 'website', sourceKind: 'page', sourceId: draft.id }, version: Date.parse(draft.updatedAt) })

    const live = await store.setVisibility('about', 'public')
    const upsert = sent.at(-1)!
    expect(parseBrainItemReport(upsert)).toEqual(upsert)
    expect(upsert).toMatchObject({
      op: 'upsert',
      item: { sourceModule: 'website', sourceKind: 'page', sourceId: live.id, ownerUserId: null, audience: { kind: 'company' }, title: 'About', text: 'We build.', ref: '/s/about' },
    })

    await store.setVisibility('about', 'private')
    expect(sent.at(-1)).toMatchObject({ op: 'delete', key: { sourceId: live.id } })
    await store.deletePage('about')
    expect(sent.at(-1)).toMatchObject({ op: 'delete', key: { sourceId: live.id } })
  })

  it('a failed report fails the write loud (no silent gap)', async () => {
    const store = withBrainReports(new InMemoryWebsiteStore(), async () => {
      throw new Error('intake down')
    })
    await expect(store.createPage({ slug: 'x', title: 'X', body: '' })).rejects.toThrow('intake down')
  })

  it('a published page’s version is its updated_at', () => {
    const r = websitePageReport({ id: 'p1', slug: 's', kind: 'doc', title: 'T', body: 'B', visibility: 'public', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' })
    expect(r).toMatchObject({ op: 'upsert', item: { sourceKind: 'doc', version: Date.parse('2026-12-02T00:00:00.000Z') } })
  })
})
