import { wikiRead } from '$lib/server/brain/wiki/read'
import { wikiSearch } from '$lib/server/brain/wiki/search'
import type { AppDatabase } from '$lib/server/db/context'
import type { BrainPrivacy } from '$lib/server/privacy/brain'

/**
 * What a prepared reply may know: pages of the company wiki, which only ever holds what is shared
 * with the whole company. So every reader of every mailbox, personal or shared, may see it, and no
 * private note, direct message or group-only file can get into a reply, whatever the mail asks for.
 * Not the per-person search on purpose: it takes no person. Privacy mode: a hidden member's person
 * page is left out and their names read "Hidden person" (the reply goes outside the company).
 */

export const KNOWLEDGE_PAGES = 4
export const KNOWLEDGE_PAGE_CHARS = 4_000

export type KnowledgePage = { title: string; text: string }

export async function companyKnowledge(
  db: AppDatabase,
  query: string,
  embed: (query: string) => Promise<number[]>,
  privacy: BrainPrivacy,
): Promise<KnowledgePage[]> {
  if (query.trim() === '') return []
  const hits = (await wikiSearch(db, query, KNOWLEDGE_PAGES, { embedQuery: embed })).filter((h) => !privacy.isHiddenPage(h.slug))
  if (hits.length === 0) return []
  return (await wikiRead(db, hits.map((h) => h.slug))).map((p) => ({ title: privacy.text(p.title), text: privacy.text(p.body.slice(0, KNOWLEDGE_PAGE_CHARS)) }))
}
