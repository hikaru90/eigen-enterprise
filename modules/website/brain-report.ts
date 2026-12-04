import type { BrainItemReport } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import type { WebsitePage, WebsiteStore } from './store'

/**
 * The website's reports to the company brain (plan/phase-brain-wiki.md W1): published pages and
 * docs, company audience (they are public, so certainly shared with the whole company), owned by
 * the company (no owner). A draft is not reported; unpublishing or deleting a page is a delete.
 * Reported where the website writes its pages: `withBrainReports` wraps the live store.
 */

export const WEBSITE_BRAIN_KINDS = ['page', 'doc'] as const

const key = (page: Pick<WebsitePage, 'id' | 'kind'>) => ({ sourceModule: 'website', sourceKind: page.kind, sourceId: page.id })

/** The report for a page as it is now: published → upsert (version = its updated_at), a draft → delete. */
export function websitePageReport(page: WebsitePage): BrainItemReport {
  const version = Date.parse(page.updatedAt)
  if (page.visibility !== 'public') return { op: 'delete', key: key(page), version }
  return {
    op: 'upsert',
    item: {
      ...key(page),
      version,
      ownerUserId: null,
      audience: { kind: 'company' },
      title: page.title,
      text: page.body,
      occurredAt: new Date(page.updatedAt),
      ref: `/s/${page.slug}`,
    },
  }
}

export type ReportToBrain = (reports: BrainItemReport | BrainItemReport[]) => Promise<unknown>

const liveReport: ReportToBrain = async (reports) => (await import('$lib/server/brain/intake/port')).reportToBrain(reports)

/** The store with every page write reported to the brain after it succeeded. */
export function withBrainReports(store: WebsiteStore, report: ReportToBrain = liveReport): WebsiteStore {
  return {
    createPage: async (input) => {
      const page = await store.createPage(input)
      await report(websitePageReport(page))
      return page
    },
    getPage: (slug) => store.getPage(slug),
    listPages: (filter) => store.listPages(filter),
    updatePage: async (slug, patch) => {
      const page = await store.updatePage(slug, patch)
      await report(websitePageReport(page))
      return page
    },
    setVisibility: async (slug, visibility) => {
      const page = await store.setVisibility(slug, visibility)
      await report(websitePageReport(page))
      return page
    },
    deletePage: async (slug) => {
      const page = await store.deletePage(slug)
      await report({ op: 'delete', key: key(page), version: Date.now() })
      return page
    },
    createContact: (input) => store.createContact(input),
  }
}

/**
 * Reports every page once (brain.intake_backfill): published ones as upserts, and a delete for every
 * page the intake holds that is no longer published or no longer exists. Returns how many reports it sent.
 */
export async function backfillWebsite(store: WebsiteStore, db?: AppDatabase): Promise<number> {
  const { brainIntakeDb, reportToBrain } = await import('$lib/server/brain/intake/port')
  const { liveSourceVersions } = await import('$lib/server/brain/intake/store')
  const handle = db ?? (await brainIntakeDb())
  const published = (await store.listPages()).filter((page) => page.visibility === 'public')
  const reports: BrainItemReport[] = published.map(websitePageReport)
  const live = new Set(published.map((page) => `${page.kind}:${page.id}`))
  for (const kind of WEBSITE_BRAIN_KINDS) {
    for (const [id, version] of await liveSourceVersions(handle, 'website', kind)) {
      if (!live.has(`${kind}:${id}`)) reports.push({ op: 'delete', key: { sourceModule: 'website', sourceKind: kind, sourceId: id }, version: version + 1 })
    }
  }
  if (reports.length > 0) await reportToBrain(reports, handle)
  return reports.length
}
