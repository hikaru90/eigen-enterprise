import type { Browser, BrowserContext, CDPSession, Page } from '@playwright/test'
// Test cache for browser e2e (scripts/test-cache/README.md): which original repo lines the
// browser executed inside functions, per test. Each page of every context the worker's browser
// opens gets its own Chromium function coverage (CDP: Profiler.startPreciseCoverage, binary and
// function-granular: block coverage and the debugger domain made tests 1.8–3× slower; Svelte 5
// compiles each template branch into its own function, so functions still tell branches apart);
// `take()` collects what ran since the previous take on every live page (and a page or context
// takes its own on close), so pages shared by serial tests are split per test like the server.
// Vite serves every module with an inline source map; coverage-lines.mjs maps the coverage back.
import fs from 'node:fs'
import path from 'node:path'
import { inlineSourceMap, prepareScript, scriptLines } from './coverage-lines.mjs'
import { mergeRanges } from './lines.mjs'

type Ranges = [number, number][]
type Prepared = NonNullable<ReturnType<typeof prepareScript>>
type V8Function = { functionName?: string; ranges: { startOffset: number; endOffset: number; count: number }[] }

const SKIP = /(^|\/)(node_modules|\.svelte-kit|\.git)(\/|$)/
const root = fs.realpathSync(process.cwd())
const exists = new Map<string, boolean>()

function relFile(abs: string): string | null {
  const clean = decodeURIComponent(abs.split('?')[0].replace(/^file:\/\//, ''))
  if (!clean.startsWith(`${root}/`)) return null
  const r = clean.slice(root.length + 1)
  if (SKIP.test(r)) return null
  if (!exists.has(r)) {
    const p = path.join(root, r)
    exists.set(r, fs.existsSync(p) && fs.statSync(p).isFile())
  }
  return exists.get(r) ? r : null
}

/** A dev-server URL (or a source resolved against one) → repo path, null outside the repo. */
export function repoFileOfUrl(url: string): string | null {
  if (url.startsWith('file://') || url.startsWith('/')) return relFile(url)
  if (!/^https?:\/\//.test(url)) return null
  const p = decodeURIComponent(new URL(url).pathname)
  if (p.startsWith('/@fs/')) return relFile(p.slice(4))
  if (p.startsWith('/@') || p.startsWith('/__')) return null
  return relFile(path.join(root, p))
}

/** url → mapping points (null: no inline source map); sources do not change during a run */
const prepared = new Map<string, Prepared | null>()
/** file → lines inside any function seen in this worker, and what was already written out */
const fnLines = new Map<string, Ranges>()
const fnWritten = new Map<string, string>()
const noMap = new Set<string>()
let noMapWritten = 0

/**
 * url → its source, fetched once over HTTP from the dev server (no debugger domain in the page):
 * Vite serves the same transformed module for the same URL during a run (an edit changes the
 * `?t=` query, and the gate records only runs with no edits). collect() checks the length
 * against the script V8 ran and fails loud on a mismatch.
 */
const sourceOf = new Map<string, Promise<string>>()
function fetchSource(url: string): Promise<string> {
  let s = sourceOf.get(url)
  if (!s) {
    s = fetch(url).then(async (res) => {
      if (!res.ok) throw new Error(`e2e deps: the dev server answered ${res.status} to ${url}`)
      return res.text()
    })
    sourceOf.set(url, s)
  }
  return s
}

const sessions = new Map<Page, Promise<CDPSession | null>>()
/** what ran since the last `take()` */
let pending = new Map<string, Ranges>()

async function collect(cdp: CDPSession): Promise<void> {
  const { result } = (await cdp.send('Profiler.takePreciseCoverage')) as {
    result: { scriptId: string; url: string; functions: V8Function[] }[]
  }
  for (const sc of result) {
    if (!sc.url) continue
    const file = repoFileOfUrl(sc.url)
    if (!file) continue
    if (!sc.functions.some((f) => f.ranges[0].count > 0)) continue
    if (!prepared.has(sc.url)) {
      const scriptSource = await fetchSource(sc.url)
      // The module function V8 reports first spans the whole script it ran.
      const whole = sc.functions[0]?.ranges[0]
      if (whole && whole.startOffset === 0 && whole.endOffset !== scriptSource.length)
        throw new Error(
          `e2e deps: ${sc.url} served ${scriptSource.length} characters but the browser ran ${whole.endOffset}; not mapping a different source`,
        )
      const map = inlineSourceMap(scriptSource)
      prepared.set(
        sc.url,
        map && prepareScript({ source: scriptSource, map, mapUrl: sc.url, toRepoFile: repoFileOfUrl }),
      )
    }
    const p = prepared.get(sc.url)
    if (!p) {
      noMap.add(file)
      continue
    }
    const out = scriptLines(p, sc.functions)
    for (const [f, r] of Object.entries(out.ran)) pending.set(f, mergeRanges([...(pending.get(f) ?? []), ...r]))
    for (const [f, r] of Object.entries(out.fn)) fnLines.set(f, mergeRanges([...(fnLines.get(f) ?? []), ...r]))
  }
}

async function takePage(page: Page): Promise<void> {
  const cdp = await sessions.get(page)
  if (!cdp || page.isClosed()) return
  try {
    await collect(cdp)
  } catch (err) {
    // A page that closed or crashed between the check and the call has nothing more to give;
    // anything else is a recording failure and must not pass quietly.
    if (page.isClosed()) return
    throw err
  }
}

function watchPage(page: Page): Promise<CDPSession | null> {
  let s = sessions.get(page)
  if (s) return s
  s = (async () => {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.startPreciseCoverage', { callCount: false, detailed: false })
    return cdp
  })().catch((err: unknown) => {
    // A popup can close before its session attaches; then it has no coverage to give.
    if (page.isClosed()) return null
    throw err
  })
  sessions.set(page, s)
  const close = page.close.bind(page)
  page.close = async (...args: Parameters<Page['close']>) => {
    await takePage(page)
    return close(...args)
  }
  page.once('close', () => sessions.delete(page))
  return s
}

function watchContext(context: BrowserContext): void {
  // Popups and window.open: watched as soon as Playwright sees them (code that ran before the
  // session attached is not recorded).
  context.on('page', (p) => void watchPage(p))
  const newPage = context.newPage.bind(context)
  context.newPage = async () => {
    const page = await newPage()
    await watchPage(page)
    return page
  }
  const close = context.close.bind(context)
  context.close = async (...args: Parameters<BrowserContext['close']>) => {
    await Promise.all(context.pages().map(takePage))
    return close(...args)
  }
}

/** Instrument a worker's browser: every context it creates (Playwright's own `context` too). */
export function watchBrowser(browser: Browser): void {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (...args: Parameters<Browser['newContext']>) => {
    const context = await newContext(...args)
    watchContext(context)
    return context
  }
}

/**
 * What the browser executed since the previous take (every live page, plus pages and contexts
 * that closed in between), and the function lines and map-less files first seen since.
 */
export async function take(): Promise<{
  lines: Record<string, Ranges>
  fnLines: Record<string, Ranges>
  noMap: string[]
}> {
  await Promise.all([...sessions.keys()].map(takePage))
  const lines = Object.fromEntries([...pending].sort(([a], [b]) => a.localeCompare(b)))
  pending = new Map()
  const fresh: Record<string, Ranges> = {}
  for (const [f, r] of fnLines) {
    const key = JSON.stringify(r)
    if (fnWritten.get(f) !== key) {
      fnWritten.set(f, key)
      fresh[f] = r
    }
  }
  const nm = [...noMap].sort()
  const newNoMap = nm.length === noMapWritten ? [] : nm
  noMapWritten = nm.length
  return { lines, fnLines: fresh, noMap: newNoMap }
}
