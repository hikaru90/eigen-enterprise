import type { BrainProcessResult, BrainQueueItem } from '$lib/server/brain/intake/types'
import type { CompileResult } from './compile'

/**
 * The wiki's background pass (plan/phase-brain-wiki.md W3) on the global job-queue tick (./tick.ts):
 *
 * 1. role and person pages are brought in line with the org chart (code only, no model);
 * 2. up to `limit` queued intake items are compiled (./compile.ts) and marked processed. A
 *    non-company item is a no-op (it never touches a page) and is marked processed too.
 *
 * Spend cap per company per tick: once the model writes of this pass cost `spendCapUsd` or more,
 * the pass stops and the rest waits for the next tick (a company is one install, so per tick =
 * per company). The cap counts the gateway's reported cost of the wiki's own writes; the Jev calls
 * count against the company's daily AI cap like every decision. The first failure marks its item
 * failed and ends the pass (the intake retries it later), so a broken provider costs one item per
 * tick, not the whole queue.
 */

export const WIKI_TICK_ITEMS = 10
export const WIKI_TICK_SPEND_CAP_USD = 0.5

export type WikiPassDeps = {
  next(limit: number): Promise<BrainQueueItem[]>
  compile(item: BrainQueueItem): Promise<CompileResult>
  mark(itemId: string, version: number, result: BrainProcessResult): Promise<boolean>
  syncPeople(): Promise<{ written: string[]; removed: string[] }>
}

export type WikiPassResult = { compiled: number; failed: number; spentUsd: number; capped: boolean }

export async function runWikiPass(
  deps: WikiPassDeps,
  opts: { limit: number; spendCapUsd: number } = { limit: WIKI_TICK_ITEMS, spendCapUsd: WIKI_TICK_SPEND_CAP_USD },
): Promise<WikiPassResult> {
  try {
    await deps.syncPeople()
  } catch (err) {
    console.error('[brain-wiki] people pages failed', { message: message(err) })
  }
  const items = await deps.next(opts.limit)
  let compiled = 0
  let failed = 0
  let spentUsd = 0
  for (const item of items) {
    if (spentUsd >= opts.spendCapUsd) return { compiled, failed, spentUsd, capped: true }
    try {
      const r = await deps.compile(item)
      spentUsd += r.costUsd
      compiled += 1
      await deps.mark(item.id, item.version, { ok: true })
    } catch (err) {
      failed += 1
      console.error('[brain-wiki] compile failed', { item: `${item.sourceModule}/${item.sourceKind}/${item.sourceId}@${item.version}`, message: message(err) })
      await deps.mark(item.id, item.version, { ok: false, error: message(err) })
      break
    }
  }
  return { compiled, failed, spentUsd, capped: spentUsd >= opts.spendCapUsd && compiled < items.length }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
