import { WIKI_PAGE_KINDS, type WikiIndex, type WikiIndexEntry } from './types'

/** The index (Karpathy's index.md): one line per page grouped by kind, in WIKI_PAGE_KINDS order. */
export function renderIndex(entries: readonly WikiIndexEntry[]): WikiIndex {
  const groups = WIKI_PAGE_KINDS.map((kind) => ({
    kind,
    entries: entries.filter((e) => e.kind === kind).sort((a, b) => a.slug.localeCompare(b.slug)),
  })).filter((g) => g.entries.length > 0)
  const markdown = groups
    .map((g) =>
      [
        `## ${g.kind}`,
        ...g.entries.map(renderIndexLine),
      ].join('\n'),
    )
    .join('\n\n')
  return { groups, markdown, pages: entries.length }
}

/** One page's index line: `- [[slug]] · title — line (updated YYYY-MM-DD, n sources)`. */
export function renderIndexLine(e: WikiIndexEntry): string {
  return `- [[${e.slug}]] · ${e.title} — ${e.indexLine} (updated ${e.updatedAt.toISOString().slice(0, 10)}, ${e.sourceCount} source${e.sourceCount === 1 ? '' : 's'})`
}
