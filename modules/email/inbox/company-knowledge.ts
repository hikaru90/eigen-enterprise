import { wikiRead } from '$lib/server/brain/wiki/read'
import { wikiSearch } from '$lib/server/brain/wiki/search'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * What a prepared reply may know: pages of the company wiki, which only ever holds what is shared
 * with the whole company. So every reader of every mailbox, personal or shared, may see it, and no
 * private note, direct message or group-only file can get into a reply, whatever the mail asks for.
 * Not the per-person search on purpose: it takes no person.
 */

export const KNOWLEDGE_PAGES = 4
export const KNOWLEDGE_PAGE_CHARS = 4_000

export type KnowledgePage = { title: string; text: string }

export async function companyKnowledge(db: AppDatabase, query: string, embed: (query: string) => Promise<number[]>): Promise<KnowledgePage[]> {
  if (query.trim() === '') return []
  const hits = await wikiSearch(db, query, KNOWLEDGE_PAGES, { embedQuery: embed })
  if (hits.length === 0) return []
  return (await wikiRead(db, hits.map((h) => h.slug))).map((p) => ({ title: p.title, text: p.body.slice(0, KNOWLEDGE_PAGE_CHARS) }))
}
