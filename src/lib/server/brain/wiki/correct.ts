import { randomUUID } from 'node:crypto'
import { reportToBrain } from '$lib/server/brain/intake/port'
import type { BrainItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import * as store from './store'

/**
 * Corrections through the assistant (plan/phase-brain-wiki.md §4.4, W5): `brain.wiki_correct`.
 * A correction becomes a source like any other — an intake item (module `brain`, kind
 * `correction`) owned by the person, shared with the whole company, naming the page it corrects in
 * a structured hint — so W3's compiler folds it in (the page is a candidate; Clef decides which claim
 * it supersedes, brain.wiki_contradicts) and a rebuild compiles it again: it survives recompiles.
 */

export const CORRECTION_SOURCE = { sourceModule: 'brain', sourceKind: 'correction' } as const

export class WikiCorrectionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WikiCorrectionError'
  }
}

export function correctionItem(page: { slug: string; title: string }, statement: string, userId: string, at: Date, id: string = randomUUID()): BrainItem {
  return {
    ...CORRECTION_SOURCE,
    sourceId: id,
    version: 1,
    ownerUserId: userId,
    audience: { kind: 'company' },
    title: `Correction to “${page.title}”`,
    text: `${statement.trim()}\n\n(A correction of the company wiki page [[${page.slug}]] “${page.title}”.)`,
    occurredAt: at,
    ref: `brain:wiki/${page.slug}`,
    entityHints: { wikiSlug: page.slug },
  }
}

/** Records `statement` as a correction of page `slug` (an old slug of a renamed page resolves) by `userId`. */
export async function correctWiki(db: AppDatabase, input: { slug: string; statement: string; userId: string }, now = new Date()): Promise<{ slug: string; correctionId: string }> {
  const statement = input.statement.trim()
  if (!statement) throw new WikiCorrectionError('A correction needs a statement.')
  let [page] = await store.livePages(db, { slugs: [input.slug] })
  if (!page) {
    const moved = (await store.liveAliases(db)).get(input.slug)
    if (moved) [page] = await store.livePages(db, { slugs: [moved] })
  }
  if (!page) throw new WikiCorrectionError(`No wiki page "${input.slug}".`)
  const item = correctionItem(page, statement, input.userId, now)
  await reportToBrain({ op: 'upsert', item }, db)
  await store.appendLog(db, 'correction', input.userId, `${page.slug}`)
  return { slug: page.slug, correctionId: item.sourceId }
}
