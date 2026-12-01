// Every e2e file imports `test` from here instead of '@playwright/test' (same API). When the
// release gate records (EE_E2E_DEPS=1, scripts/test-cache/README.md), each test asks the dev
// server which repo files ran since the previous ask, before (beforeAll hooks, the gap between
// tests) and after it, and notes them under its file, with the original lines that executed
// inside functions on the server and in the browser (every page of every context the worker's
// browser opens records Chromium block coverage). A file without that record always runs.
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { test as base } from '@playwright/test'
import { take as takeBrowser, watchBrowser } from '../../../scripts/test-cache/browser-coverage'
import { mergeRanges } from '../../../scripts/test-cache/lines.mjs'

export * from '@playwright/test'

type Ranges = [number, number][]

async function record(baseURL: string | undefined, file: string): Promise<void> {
  const out = process.env.EE_E2E_DEPS_OUT
  if (!out || !baseURL)
    throw new Error('e2e deps: EE_E2E_DEPS_OUT and baseURL must be set when EE_E2E_DEPS=1')
  const res = await fetch(`${baseURL}/__e2e-deps/take`, { method: 'POST' })
  if (!res.ok)
    throw new Error(`e2e deps: the dev server answered ${res.status} to /__e2e-deps/take`)
  const server = (await res.json()) as { files: string[]; inner: string[]; lines: Record<string, Ranges> }
  const browser = await takeBrowser()
  const lines: Record<string, Ranges> = { ...server.lines }
  for (const [f, r] of Object.entries(browser.lines)) lines[f] = mergeRanges([...(lines[f] ?? []), ...r])
  // One file per worker (TEST_PARALLEL_INDEX): workers never append to the same file.
  const worker = process.env.TEST_PARALLEL_INDEX ?? '0'
  appendFileSync(
    path.join(out, `raw-${worker}.jsonl`),
    `${JSON.stringify({
      file: path.relative(process.cwd(), file),
      files: server.files,
      inner: server.inner,
      lines: Object.fromEntries(Object.entries(lines).sort(([a], [b]) => a.localeCompare(b))),
    })}\n`,
  )
  // The browser's function lines and map-less files, for graph.json (playwright-deps.ts).
  if (Object.keys(browser.fnLines).length > 0 || browser.noMap.length > 0)
    appendFileSync(
      path.join(out, `fn-${worker}.jsonl`),
      `${JSON.stringify({ fnLines: browser.fnLines, noMap: browser.noMap })}\n`,
    )
}

export const test = base.extend<{ e2eDeps: void }>({
  // Wrapping the worker's browser (only when a test uses one) instruments every context it opens.
  browser: [
    async ({ browser }, use) => {
      if (process.env.EE_E2E_DEPS === '1') watchBrowser(browser)
      await use(browser)
    },
    { scope: 'worker' },
  ],
  e2eDeps: [
    async ({ baseURL }, use, testInfo) => {
      if (process.env.EE_E2E_DEPS !== '1') return use()
      await record(baseURL, testInfo.file)
      await use()
      await record(baseURL, testInfo.file)
    },
    { auto: true },
  ],
})
