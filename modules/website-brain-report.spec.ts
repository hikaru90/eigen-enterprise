import { describe, expect, it } from 'vitest'
import { parseBrainItemReport } from '$lib/server/brain/intake/types'
import { websitePageReport } from './website/brain-report'

/**
 * The website's brain reports pass the intake's own validator (moved here from
 * modules/website/brain-report.spec.ts when website went onto the SDK: the validator is the core's,
 * a module spec imports only the SDK).
 */
describe('website → brain reports, as the intake reads them', () => {
  it('a published page is a valid upsert, a draft a valid delete', () => {
    const page = {
      id: '3b0a6f2e-8f7c-4d0e-9a51-1d2c3b4a5f60',
      slug: 'about',
      kind: 'page' as const,
      title: 'About',
      body: 'We build.',
      visibility: 'public' as const,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T11:00:00.000Z',
    }
    const upsert = websitePageReport(page)
    expect(parseBrainItemReport(upsert)).toEqual(upsert)
    const draft = websitePageReport({ ...page, visibility: 'private' })
    expect(parseBrainItemReport(draft)).toEqual(draft)
  })
})
