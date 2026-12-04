import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'

/**
 * Quick search (wish b932e322): the ⌘K spotlight finds features (pages and settings),
 * modules, people (members, AI co-workers, contacts) and the company brain as you type.
 * The spotlight is a client of `search.quick`, so the CLI, MCP and the agent run the same
 * search. Matching is plain text search of the typed query against titles (and, after
 * them, subtitles): no meaning is decided here — what may be found comes from structured
 * sources (the nav and settings definitions, the module registry, the org chart, the
 * contacts the caller may see), each filtered by the caller's own access.
 */

export const KERNEL_SEARCH_TOOL_NAMES = ['search.quick'] as const

export const quickSearchEntrySchema = z.object({
  kind: z.enum(['feature', 'module', 'person', 'brain']),
  id: z.string(),
  title: z.string(),
  subtitle: z.string().nullable(),
  href: z.string(),
  /** Other names the entry is found by (a module's name in the other UI languages). */
  aliases: z.array(z.string()).optional(),
})
export type QuickSearchEntry = z.infer<typeof quickSearchEntrySchema>

export const QUICK_SEARCH_DEFAULT_LIMIT = 8

export type QuickSearchPort = {
  /** Everything the caller may find (pages they may open, active modules, people they may see). */
  sources(ctx: ToolContext): Promise<QuickSearchEntry[]>
}

const quickInput = z
  .object({
    query: z.string().trim().min(1).max(200),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict()

/** Lowercase without accents, so "mull" finds "Müller". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** 4 name prefix, 3 a name word starts with it, 2 inside the name, 0 no match. */
function nameScore(name: string, q: string): number {
  const folded = fold(name)
  if (folded.startsWith(q)) return 4
  if (folded.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q))) return 3
  if (folded.includes(q)) return 2
  return 0
}

/** The best of the title and its aliases; else 1 inside the subtitle, 0 no match. */
function score(entry: QuickSearchEntry, q: string): number {
  const best = Math.max(...[entry.title, ...(entry.aliases ?? [])].map((n) => nameScore(n, q)))
  if (best > 0) return best
  if (entry.subtitle !== null && fold(entry.subtitle).includes(q)) return 1
  return 0
}

/** The best matches first; ties keep the sources' order (features, modules, people, brain). */
export function rankQuickSearch(
  entries: readonly QuickSearchEntry[],
  query: string,
  limit: number,
): QuickSearchEntry[] {
  const q = fold(query.trim())
  if (q === '') return []
  return entries
    .map((entry, at) => ({ entry, at, s: score(entry, q) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.at - b.at)
    .slice(0, limit)
    .map((r) => r.entry)
}

export function createSearchTools(deps: { port: QuickSearchPort }): ToolDescriptor[] {
  return [
    {
      name: 'search.quick',
      module: 'kernel',
      summary:
        'Quick search (the ⌘K spotlight): find features and settings pages, active modules, people (members, AI co-workers, the contacts you may see) and the company brain by name. Returns the best matches with the page each opens (href). Plain name matching, best first.',
      auditClass: 'read',
      inputSchema: quickInput,
      outputSchema: z.object({ results: z.array(quickSearchEntrySchema) }),
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = quickInput.parse(input)
        const entries = await deps.port.sources(ctx)
        return { results: rankQuickSearch(entries, i.query, i.limit ?? QUICK_SEARCH_DEFAULT_LIMIT) }
      },
    },
  ]
}
