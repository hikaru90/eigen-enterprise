import type { CompileResult } from './compile'
import { brainItemsPerPass, runIntakePass } from '$lib/server/brain/intake/pass'
import type { BrainPassRecord, BrainPassStop, BrainProcessResult, BrainQueueItem } from '$lib/server/brain/intake/types'
import { brainErrorMessage } from '../error-message'

/**
 * The wiki's background pass (plan/phase-brain-wiki.md W3) on the global job-queue tick (./tick.ts):
 *
 * 1. role and person pages are brought in line with the org chart (code only, no model);
 * 2. up to `limit` (BRAIN_INTAKE_ITEMS_PER_PASS) queued intake items are claimed and compiled one at a
 *    time (./compile.ts, ../intake/pass.ts) and marked processed. A non-company item is a no-op (it
 *    never touches a page) and is marked processed too. The payer's AI cap or a rate-limited
 *    provider stops the pass with those items still queued, not failed.
 *
 * Spend cap per company per tick: once the model writes of this pass cost `spendCapUsd` or more,
 * the pass stops and the rest waits for the next tick (a company is one install, so per tick =
 * per company). The cap counts the gateway's reported cost of the wiki's own writes; the Jev calls
 * count against the company's daily AI cap like every decision. The first failure marks its item
 * failed and ends the pass (the intake retries it later), so a broken provider costs one item per
 * tick, not the whole queue.
 *
 * 3. (W4) pages changed since their last embedding are embedded for brain.wiki_search, after the
 *    items (also when the pass stopped early). A failure is logged loudly; search then finds those
 *    pages lexically until the next pass.
 */

export const WIKI_TICK_SPEND_CAP_USD = 0.5

export type WikiPassDeps = {
  next(limit: number): Promise<BrainQueueItem[]>
  compile(item: BrainQueueItem): Promise<CompileResult>
  mark(itemId: string, version: number, result: BrainProcessResult): Promise<boolean>
  /** Hands claimed items back unprocessed (the pass stopped early). */
  release(itemIds: readonly string[]): Promise<void>
  record(pass: BrainPassRecord): Promise<void>
  syncPeople(): Promise<{ written: string[]; removed: string[] }>
  /** W4: embeds pages whose embedding is missing or older than the page (brain.wiki_search); returns how many. */
  embedPages(): Promise<number>
}

export type WikiPassResult = { compiled: number; failed: number; spentUsd: number; capped: boolean; released: number; stoppedBy: BrainPassStop | null }

export async function runWikiPass(
  deps: WikiPassDeps,
  opts: { limit: number; spendCapUsd: number } = { limit: brainItemsPerPass(), spendCapUsd: WIKI_TICK_SPEND_CAP_USD },
): Promise<WikiPassResult> {
  try {
    await deps.syncPeople()
  } catch (err) {
    console.error('[brain-wiki] people pages failed', { message: message(err) })
  }
  const result = await compileItems(deps, opts)
  try {
    await deps.embedPages()
  } catch (err) {
    console.error('[brain-wiki] page embeddings failed', { message: message(err) })
  }
  return result
}

async function compileItems(deps: WikiPassDeps, opts: { limit: number; spendCapUsd: number }): Promise<WikiPassResult> {
  const r = await runIntakePass(
    {
      claim: deps.next,
      process: async (item) => ({ costUsd: (await deps.compile(item)).costUsd }),
      mark: (item, result) => deps.mark(item.id, item.version, result),
      release: deps.release,
      record: deps.record,
    },
    // One at a time: a wiki compile reads a page, has the model rewrite it and writes it back, so two
    // items touching the same page at once would lose one's edit.
    { consumer: 'wiki', concurrency: 1, limit: opts.limit, spendCapUsd: opts.spendCapUsd },
  )
  return { compiled: r.processed, failed: r.failed, spentUsd: r.spentUsd, capped: r.stoppedBy === 'budget', released: r.released, stoppedBy: r.stoppedBy }
}

function message(err: unknown): string {
  return brainErrorMessage(err)
}
