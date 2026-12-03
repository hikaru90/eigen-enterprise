import type { AppDatabase } from '$lib/server/db/context'
import { renderIndex, renderIndexLine } from './index-view'
import { wikiRead } from './read'
import * as store from './store'
import { COMPANY_PAGE_SLUG, WIKI_PAGE_KINDS, type WikiIndexEntry, type WikiPageView } from './types'

/**
 * The wiki slice of a turn's context (plan/phase-brain-wiki.md §4.2, W4): the `company` overview
 * page plus the index (one line per page, grouped by kind) within a token budget. Pure structure,
 * no model.
 *
 * Past the budget it turns two-level (Karpathy: a top index of kind indexes): each kind with its
 * page count and the call that lists it in full (`brain.wiki_index {"kind": …}`), then the most
 * recently updated lines that still fit. An overview longer than half the budget is cut, with the
 * call that reads the rest.
 */

export const WIKI_TURN_BUDGET_TOKENS = 6_000
export const WIKI_TURN_OPEN = '[company wiki]'
export const WIKI_TURN_CLOSE = '[/company wiki]'

/** Tokens as the turn budget counts them: about four characters each (structure, no tokenizer). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export type WikiTurnContext = { mode: 'empty' | 'full' | 'two-level'; markdown: string; tokens: number; pages: number }

const GUIDE =
  'The company wiki: compiled by the brain from content shared with the whole company. Read pages with brain.wiki_read {"slugs":[…]}; each section names the sources it rests on, so cite those. brain.wiki_search finds pages by meaning. Content only some people may see is not here: search it with your other tools.'

function wrap(parts: string[]): string {
  return [WIKI_TURN_OPEN, GUIDE, ...parts, WIKI_TURN_CLOSE].join('\n\n')
}

function overviewPart(overview: WikiPageView | null, maxTokens: number): string {
  if (!overview) return '### Overview\n\nNo company overview page yet.'
  const head = '### Overview (page "company")\n\n'
  const full = `${head}${overview.body.trim()}`
  if (estimateTokens(full) <= maxTokens) return full
  const more = `\n…(cut here; the rest: brain.wiki_read {"slugs":["${COMPANY_PAGE_SLUG}"]})`
  const room = maxTokens * 4 - head.length - more.length
  if (room <= 0) return `${head.trim()}${more}`
  return `${head}${overview.body.trim().slice(0, room).replace(/\s+\S*$/, '')}${more}`
}

export function buildWikiTurnContext(input: { overview: WikiPageView | null; entries: readonly WikiIndexEntry[] }, budgetTokens: number = WIKI_TURN_BUDGET_TOKENS): WikiTurnContext {
  const { overview, entries } = input
  if (!overview && entries.length === 0) return { mode: 'empty', markdown: '', tokens: 0, pages: 0 }
  const pages = entries.length

  const fullIndex = `### Index (${pages} page${pages === 1 ? '' : 's'}, by kind)\n\n${renderIndex(entries).markdown}`
  const fullOverview = overviewPart(overview, Number.POSITIVE_INFINITY)
  const full = wrap([fullOverview, fullIndex])
  if (estimateTokens(full) <= budgetTokens) return { mode: 'full', markdown: full, tokens: estimateTokens(full), pages }

  const kinds = WIKI_PAGE_KINDS.map((kind) => ({ kind, n: entries.filter((e) => e.kind === kind).length })).filter((k) => k.n > 0)
  const top = [
    `### Index (${pages} pages: too many for one turn, so by kind; list a kind in full with the call shown)`,
    '',
    ...kinds.map((k) => `- ${k.kind}: ${k.n} page${k.n === 1 ? '' : 's'} → brain.wiki_index {"kind":"${k.kind}"}`),
  ].join('\n')
  const recentHead = '### Recently updated'
  const skeleton = wrap(['', top, recentHead])
  if (estimateTokens(skeleton) > budgetTokens) {
    throw new Error(`The wiki turn budget of ${budgetTokens} tokens is too small even for the index by kind (${estimateTokens(skeleton)} tokens).`)
  }
  const overviewText = overviewPart(overview, Math.min(Math.floor(budgetTokens / 2), budgetTokens - estimateTokens(skeleton)))
  const recent = [...entries].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.slug.localeCompare(b.slug))
  const lines: string[] = []
  for (const e of recent) {
    const next = wrap([overviewText, top, [recentHead, '', ...lines, renderIndexLine(e)].join('\n')])
    if (estimateTokens(next) > budgetTokens) break
    lines.push(renderIndexLine(e))
  }
  const markdown = wrap([overviewText, top, [recentHead, '', ...lines].join('\n')])
  return { mode: 'two-level', markdown, tokens: estimateTokens(markdown), pages }
}

/** The wiki slice for a turn, read on `reader` (the member's handle: RLS applies). */
export async function wikiTurnContext(reader: AppDatabase, budgetTokens: number = WIKI_TURN_BUDGET_TOKENS): Promise<WikiTurnContext> {
  const [overview] = await wikiRead(reader, [COMPANY_PAGE_SLUG])
  return buildWikiTurnContext({ overview: overview ?? null, entries: await store.indexEntries(reader) }, budgetTokens)
}
