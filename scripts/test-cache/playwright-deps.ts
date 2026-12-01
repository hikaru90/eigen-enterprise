// Test cache for browser e2e (scripts/test-cache/README.md): Playwright global setup, after the
// harness's own (src/routes/e2e/global-setup.ts). When the gate records (EE_E2E_DEPS=1), the
// code that ran on each shard's dev server up to here (start, readiness check, the shard's
// owner) is noted as "startup" — a change there re-runs every e2e file — and at the end every
// server's import graph is merged, with the line data selection by line needs: per file the
// lines inside any function (servers, and the browser's from the workers' fn-*.jsonl), the
// lines of its import declarations (parsed from the file as committed), and the files that ran
// without a source map. Both go to EE_E2E_DEPS_OUT.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { mergeRanges } from './lines.mjs'
import { importLinesOf } from './source-lines.mjs'

type Ranges = [number, number][]
type Graph = {
  importers: Record<string, string[]>
  inner: string[]
  seen: string[]
  fnLines: Record<string, Ranges>
  noMap: string[]
}
type Taken = { files: string[]; inner: string[]; lines: Record<string, Ranges> }

function mergeLines(all: Record<string, Ranges>[]): Record<string, Ranges> {
  const out: Record<string, Ranges> = {}
  for (const m of all) for (const [f, r] of Object.entries(m)) out[f] = mergeRanges([...(out[f] ?? []), ...r])
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)))
}

function shardUrls(): string[] {
  const shards = JSON.parse(process.env.E2E_SHARDS ?? 'null') as { baseURL: string }[] | null
  if (!shards?.length)
    throw new Error('e2e deps: E2E_SHARDS is not set (playwright.config.ts sets it)')
  return shards.map((s) => s.baseURL)
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok)
    throw new Error(`e2e deps: the dev server answered ${res.status} to ${url} (is the plugin on?)`)
  return (await res.json()) as T
}

export default async function setup(): Promise<(() => Promise<void>) | undefined> {
  if (process.env.EE_E2E_DEPS !== '1') return undefined
  const out = process.env.EE_E2E_DEPS_OUT
  if (!out) throw new Error('e2e deps: EE_E2E_DEPS_OUT must be set when EE_E2E_DEPS=1')
  const urls = shardUrls()
  const taken = await Promise.all(
    urls.map((u) => json<Taken>(`${u}/__e2e-deps/take`, { method: 'POST' })),
  )
  const union = (lists: string[][]) => [...new Set(lists.flat())].sort()
  writeFileSync(
    path.join(out, 'startup.json'),
    JSON.stringify({
      files: union(taken.map((t) => t.files)),
      inner: union(taken.map((t) => t.inner)),
      lines: mergeLines(taken.map((t) => t.lines)),
    }),
  )
  return async () => {
    const graphs = await Promise.all(urls.map((u) => json<Graph>(`${u}/__e2e-deps/graph`)))
    const importers: Record<string, Set<string>> = {}
    for (const g of graphs)
      for (const [file, imps] of Object.entries(g.importers))
        for (const i of imps) (importers[file] ??= new Set()).add(i)
    const browser = readdirSync(out)
      .filter((f) => f.startsWith('fn-') && f.endsWith('.jsonl'))
      .flatMap((f) => readFileSync(path.join(out, f), 'utf8').split('\n').filter(Boolean))
      .map((l) => JSON.parse(l) as { fnLines: Record<string, Ranges>; noMap: string[] })
    const fnLines = mergeLines([...graphs.map((g) => g.fnLines), ...browser.map((b) => b.fnLines)])
    // Read from the tree the run tested: the gate records only clean trees, so these are the
    // lines `git diff <this commit>` numbers on its old side.
    const importLines: Record<string, Ranges> = {}
    for (const file of Object.keys(fnLines)) {
      const abs = path.join(process.cwd(), file)
      if (!existsSync(abs)) throw new Error(`e2e deps: ${file} has coverage but is not on disk`)
      const lines = importLinesOf(file, readFileSync(abs, 'utf8'))
      if (lines) importLines[file] = lines
    }
    const merged: Graph & { importLines: Record<string, Ranges> } = {
      importers: Object.fromEntries(Object.entries(importers).map(([k, v]) => [k, [...v].sort()])),
      inner: union(graphs.map((g) => g.inner)),
      seen: union(graphs.map((g) => g.seen)),
      fnLines,
      importLines,
      // A Svelte component's style sub-module carries no map while its code does: only files
      // with no line data from any of their modules are map-less.
      noMap: union([...graphs.map((g) => g.noMap), ...browser.map((b) => b.noMap)]).filter((f) => !fnLines[f]),
    }
    writeFileSync(path.join(out, 'graph.json'), JSON.stringify(merged))
  }
}
