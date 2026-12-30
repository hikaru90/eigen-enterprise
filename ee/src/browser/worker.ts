import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import type { BrowserContext, CDPSession, Cookie, Download, Locator, Page } from 'playwright-core'
import { z } from 'zod'
import { elementFacts, seenMark, type ElementFacts } from './element.ts'
import { CHROMIUM_EXECUTABLE, PLAYWRIGHT_CORE } from '../capabilities.ts'

/**
 * The program inside the co-workers' browser unit (`ee browser-worker`, started by service.ts): it
 * drives one headless Chromium on one co-worker's profile and answers on a unix socket. It runs as
 * ee-browser in its own network namespace; nothing listens on a port, so no page can reach it.
 *
 * Who sees what is decided here, in one place: while a person has control, every co-worker
 * operation is refused (`held`), and only that person gets the picture and may send input. What
 * they type goes straight to the page: it is never logged, answered or written down. When they hand
 * back, the page is loaded afresh before the co-worker sees it again, so nothing typed into a form
 * is left in it.
 */

export const VIEWPORT = { width: 1280, height: 800 }
/** Characters of page text one answer holds. */
export const PAGE_MAX_CHARS = 60_000
export const FILE_MAX_BYTES = 25 * 1024 * 1024
const NAV_TIMEOUT_MS = 30_000
const ACT_TIMEOUT_MS = 10_000
/** How long a picture request waits for the page to change. */
const FRAME_WAIT_MS = 10_000

export const BROWSER_PROBLEM = {
  invalid: 'urn:ee:invalid_input',
  held: 'urn:ee:browser_held',
  noPage: 'urn:ee:browser_no_page',
  element: 'urn:ee:browser_element',
  failed: 'urn:ee:browser_failed',
} as const

export class BrowserProblem extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
  ) {
    super(message)
  }
}

const person = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const ref = z.string().regex(/^(f\d+)?e\d+$/, 'an element ref from the last read, like e12')
const coordinate = z.number().finite().min(0).max(10_000)
const modifiers = z.number().int().min(0).max(15)
const inputEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mouse'), action: z.enum(['move', 'down', 'up']), x: coordinate, y: coordinate, button: z.enum(['none', 'left', 'middle', 'right']), clicks: z.number().int().min(0).max(3), modifiers }).strict(),
  z.object({ type: z.literal('wheel'), x: coordinate, y: coordinate, dx: z.number().finite(), dy: z.number().finite() }).strict(),
  z.object({ type: z.literal('key'), action: z.enum(['down', 'up']), key: z.string().max(32), code: z.string().max(32), keyCode: z.number().int().min(0).max(255), text: z.string().max(8).optional(), modifiers }).strict(),
  z.object({ type: z.literal('text'), text: z.string().max(10_000) }).strict(),
])
export type BrowserInputEvent = z.infer<typeof inputEvent>

/** The address the co-worker read the ref on: an act that waited for an approval must not land on another page. */
const seenOn = z.string().min(1).max(4096)
/** The element as `inspect` judged it: an act on anything else is refused. */
const seen = z.string().regex(/^[0-9a-f]{64}$/)
const siteHost = z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/)
/** A site a person signed in to in this profile (sites.json). */
export const signedInSite = z.object({ host: siteHost, at: z.string().max(40), by: person }).strict()
export const signedInSites = z.array(signedInSite).max(500)
export type SignedInSite = z.infer<typeof signedInSite>

const OPS = {
  open: z.object({ url: z.string().min(1).max(4096) }).strict(),
  read: z.object({ offset: z.number().int().min(0).optional() }).strict(),
  inspect: z.object({ page: seenOn, ref }).strict(),
  click: z.object({ page: seenOn, ref, seen }).strict(),
  type: z.object({ page: seenOn, ref, seen, text: z.string().max(20_000), submit: z.boolean().optional() }).strict(),
  choose: z.object({ page: seenOn, ref, seen, option: z.string().min(1).max(500) }).strict(),
  upload: z.object({ page: seenOn, ref, name: z.string().min(1).max(255), mime: z.string().max(255), data: z.string() }).strict(),
  download: z.object({ ref: ref.optional() }).strict(),
  take: z.object({ person }).strict(),
  'hand-back': z.object({ person: person.optional() }).strict(),
  frame: z.object({ person, after: z.number().int().min(0) }).strict(),
  input: z.object({ person, events: z.array(inputEvent).min(1).max(200) }).strict(),
  'sign-out': z.object({ site: siteHost }).strict(),
  status: z.object({}).strict(),
} as const
type Op = keyof typeof OPS

export type PageView = {
  url: string
  title: string
  text: string
  /** Where the next part starts; null at the end. */
  next: number | null
  /** Files the page started to download; `download` without a ref fetches the first. */
  downloads: string[]
}
export type BrowserFile = { name: string; mime: string; data: string }
export type Frame = { seq: number; image: string | null; url: string; controlledBy: string | null }

/** The page address the browser opens: http and https only (where it leads is the network's to limit). */
export function webUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new BrowserProblem(400, BROWSER_PROBLEM.invalid, 'that is not a web address')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BrowserProblem(400, BROWSER_PROBLEM.invalid, 'only http and https addresses can be opened')
  if (url.username || url.password) throw new BrowserProblem(400, BROWSER_PROBLEM.invalid, 'an address with a user name or password in it is not opened')
  return url.href
}

const hostOf = (raw: string): string | null => {
  const url = URL.canParse(raw) ? new URL(raw) : null
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.hostname : null
}

/** The file name a Content-Disposition header gives, or null. */
export function dispositionName(header: string | undefined): string | null {
  const extended = /filename\*=(?:UTF-8)?''([^;]+)/i.exec(header ?? '')?.[1]
  if (extended) {
    try {
      return basename(decodeURIComponent(extended.trim()))
    } catch {
      return null
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header ?? '')?.[1]
  return plain ? basename(plain.trim()) : null
}

export type WorkerDeps = { profile: string; launch: (chromeDir: string) => Promise<BrowserContext>; now?: () => Date }

export class BrowserWorker {
  private ctx!: BrowserContext
  private page: Page | null = null
  private controlledBy: string | null = null
  /** Hosts the pages showed while the person had control: where they may have signed in. */
  private readonly visited = new Set<string>()
  private readonly held: Download[] = []
  private queue: Promise<unknown> = Promise.resolve()
  private cast: { page: Page; session: CDPSession } | null = null
  private picture: { seq: number; image: string | null } = { seq: 0, image: null }
  private waiting = new Set<() => void>()

  constructor(private readonly d: WorkerDeps) {}

  async start(): Promise<void> {
    await mkdir(join(this.d.profile, 'chrome'), { recursive: true, mode: 0o700 })
    this.ctx = await this.d.launch(join(this.d.profile, 'chrome'))
    // Chromium drops session cookies when it closes, and many sign-ins are one: ee keeps them in the profile.
    const saved = await this.stored('session-cookies.json')
    if (Array.isArray(saved) && saved.length > 0) await this.ctx.addCookies(saved as Cookie[])
    this.ctx.on('page', (p) => this.adopt(p))
    for (const p of this.ctx.pages()) this.adopt(p)
  }

  /** Saves the sign-ins and closes Chromium properly (it writes its cookies out). */
  async stop(): Promise<void> {
    await this.exclusive(async () => {
      if (this.controlledBy) await this.rememberSites(this.controlledBy)
      await this.saveSession()
      await this.ctx.close()
    })
  }

  async run(op: Op, raw: unknown): Promise<unknown> {
    const parsed = OPS[op].safeParse(raw)
    // Only the field and the rule, never the value: an input may hold what a person typed.
    if (!parsed.success) throw new BrowserProblem(400, BROWSER_PROBLEM.invalid, parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const i = parsed.data as never
    switch (op) {
      case 'status':
        return { controlledBy: this.controlledBy, url: this.page?.url() ?? null }
      case 'open':
        return this.act((x) => this.open(x), i as z.infer<typeof OPS.open>)
      case 'read':
        return this.act((x) => this.view(x.offset), i as z.infer<typeof OPS.read>)
      case 'inspect':
        return this.act((x) => this.inspect(x), i as z.infer<typeof OPS.inspect>)
      case 'click':
        return this.act(async (x) => {
          await this.sameElement(x)
          await this.on(x.ref, (l) => l.click({ timeout: ACT_TIMEOUT_MS }))
          return this.settledView()
        }, i as z.infer<typeof OPS.click>)
      case 'type':
        return this.act((x) => this.type(x), i as z.infer<typeof OPS.type>)
      case 'choose':
        return this.act(async (x) => {
          await this.sameElement(x)
          await this.on(x.ref, (l) => l.selectOption({ label: x.option }, { timeout: ACT_TIMEOUT_MS }))
          return this.settledView()
        }, i as z.infer<typeof OPS.choose>)
      case 'upload':
        return this.act((x) => this.upload(x), i as z.infer<typeof OPS.upload>)
      case 'download':
        return this.act((x) => this.download(x), i as z.infer<typeof OPS.download>)
      case 'take':
        return this.take((i as z.infer<typeof OPS.take>).person)
      case 'hand-back':
        return this.handBack((i as { person?: string }).person)
      case 'frame':
        return this.frame(i)
      case 'input':
        return this.input(i)
      case 'sign-out':
        return this.signOut((i as z.infer<typeof OPS['sign-out']>).site)
    }
  }

  // ─── The co-worker's operations ─────────────────────────────────────────

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn)
    this.queue = next.catch(() => undefined)
    return next
  }

  /** One co-worker operation: one at a time, and none while a person has control. */
  private act<I, O>(fn: (input: I) => Promise<O>, input: I): Promise<O> {
    return this.exclusive(async () => {
      if (this.controlledBy) throw new BrowserProblem(409, BROWSER_PROBLEM.held, 'a person has control of the browser right now; wait until they hand it back')
      const out = await fn(input)
      await this.saveSession()
      return out
    })
  }

  private current(): Page {
    if (!this.page || this.page.url() === 'about:blank') throw new BrowserProblem(409, BROWSER_PROBLEM.noPage, 'no page is open; open one first')
    return this.page
  }

  private samePage(url: string): void {
    if (this.current().url() !== url) throw new BrowserProblem(409, BROWSER_PROBLEM.element, 'the browser shows another page than the one you name; read it again and use the url and refs it gives')
  }

  /** What the element really is, and the mark an act on it must carry. */
  private async inspect(i: { page: string; ref: string }): Promise<{ facts: ElementFacts; seen: string }> {
    this.samePage(i.page)
    const facts = await this.on(i.ref, (l) => l.evaluate(elementFacts, undefined, { timeout: ACT_TIMEOUT_MS }))
    return { facts, seen: seenMark(facts) }
  }

  private async sameElement(i: { page: string; ref: string; seen: string }): Promise<void> {
    if ((await this.inspect(i)).seen !== i.seen) throw new BrowserProblem(409, BROWSER_PROBLEM.element, `${i.ref} changed since it was checked; read the page again`)
  }

  private async open(i: { url: string }): Promise<PageView> {
    const url = webUrl(i.url)
    const page = this.page ?? (await this.ctx.newPage())
    const before = this.held.length
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS })
    } catch (err) {
      // An address that is a file starts a download instead of a page.
      await page.waitForTimeout(300)
      if (this.held.length === before) throw new BrowserProblem(502, BROWSER_PROBLEM.failed, `the page could not be opened: ${firstLine(err)}`)
    }
    return this.settledView()
  }

  private async on<T>(r: string, fn: (l: Locator) => Promise<T>): Promise<T> {
    try {
      return await fn(this.current().locator(`aria-ref=${r}`))
    } catch (err) {
      if (err instanceof BrowserProblem) throw err
      throw new BrowserProblem(409, BROWSER_PROBLEM.element, `that did not work on ${r}: ${firstLine(err)} Read the page again: refs change when it does.`)
    }
  }

  private async type(i: { page: string; ref: string; seen: string; text: string; submit?: boolean }): Promise<PageView> {
    await this.sameElement(i)
    await this.on(i.ref, async (l) => {
      if ((await l.getAttribute('type', { timeout: ACT_TIMEOUT_MS }))?.toLowerCase() === 'password') {
        throw new BrowserProblem(403, BROWSER_PROBLEM.invalid, 'that is a password field: only a person fills it. Ask for a sign-in instead.')
      }
      await l.fill(i.text, { timeout: ACT_TIMEOUT_MS })
      if (i.submit) await l.press('Enter', { timeout: ACT_TIMEOUT_MS })
    })
    return this.settledView()
  }

  private async upload(i: { page: string; ref: string; name: string; mime: string; data: string }): Promise<PageView> {
    this.samePage(i.page)
    const file = { name: i.name, mimeType: i.mime, buffer: Buffer.from(i.data, 'base64') }
    const page = this.current()
    await this.on(i.ref, async (l) => {
      const direct = await l.evaluate((el) => el.tagName === 'INPUT' && (el as unknown as { type: string }).type === 'file', undefined, { timeout: ACT_TIMEOUT_MS })
      if (direct) return l.setInputFiles(file, { timeout: ACT_TIMEOUT_MS })
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: ACT_TIMEOUT_MS }), l.click({ timeout: ACT_TIMEOUT_MS })])
      await chooser.setFiles(file)
    })
    return this.settledView()
  }

  /** With a ref: the file behind a link (a plain read, nothing is clicked). Without: the first file a click started. */
  private async download(i: { ref?: string }): Promise<BrowserFile> {
    if (i.ref === undefined) {
      const d = this.held.shift()
      if (!d) throw new BrowserProblem(409, BROWSER_PROBLEM.noPage, 'the page has started no download; pass the ref of a link, or click what starts it first')
      const path = await d.path()
      try {
        return { name: basename(d.suggestedFilename()), mime: '', data: withinLimit(await readFile(path)).toString('base64') }
      } finally {
        await d.delete()
      }
    }
    const href = await this.on(i.ref, (l) => l.evaluate((el) => (el.closest('a') as unknown as { href?: string } | null)?.href ?? '', undefined, { timeout: ACT_TIMEOUT_MS }))
    if (!hostOf(href)) throw new BrowserProblem(409, BROWSER_PROBLEM.element, `${i.ref} is not a link to a file; click it, then download without a ref`)
    const res = await this.ctx.request.get(href, { timeout: NAV_TIMEOUT_MS }).catch((err: unknown) => {
      throw new BrowserProblem(502, BROWSER_PROBLEM.failed, `the file could not be downloaded: ${firstLine(err)}`)
    })
    try {
      if (!res.ok()) throw new BrowserProblem(502, BROWSER_PROBLEM.failed, `the site answered ${res.status()} for that file`)
      const headers = res.headers()
      if (Number(headers['content-length'] ?? 0) > FILE_MAX_BYTES) tooLarge()
      const name = dispositionName(headers['content-disposition']) ?? decodedName(res.url())
      return { name, mime: (headers['content-type'] ?? '').split(';')[0]!.trim(), data: withinLimit(await res.body()).toString('base64') }
    } finally {
      await res.dispose()
    }
  }

  private async settledView(): Promise<PageView> {
    const page = this.page
    if (page) {
      // A click may open a page, start a request or change the page in place: a short, bounded wait.
      await page.waitForTimeout(400)
      await page.waitForLoadState('load', { timeout: 5_000 }).catch(() => undefined)
    }
    return this.view()
  }

  /** The page as text with element refs. Password fields read as empty, whoever filled them. */
  private async view(offset = 0): Promise<PageView> {
    const downloads = this.held.map((d) => basename(d.suggestedFilename()))
    if (downloads.length > 0 && this.page?.url() === 'about:blank') return { url: 'about:blank', title: '', text: '', next: null, downloads }
    const page = this.current()
    const passwords = page.frames().map((f) => f.locator('input[type="password" i]'))
    const values = await Promise.all(passwords.map((l) => l.evaluateAll((els) => els.map((el) => {
      const input = el as unknown as { value: string }
      const value = input.value
      input.value = ''
      return value
    })))).catch(() => {
      // Never a read that might show one: the page changed underneath, so it is read again.
      throw new BrowserProblem(409, BROWSER_PROBLEM.failed, 'the page changed while it was read; read it again')
    })
    let text: string
    try {
      text = await page.ariaSnapshot({ mode: 'ai', timeout: ACT_TIMEOUT_MS })
    } finally {
      await Promise.all(passwords.map((l, n) => l.evaluateAll((els, was) => els.forEach((el, k) => {
        ;(el as unknown as { value: string }).value = was[k] ?? ''
      }), values[n]!).catch(() => undefined)))
    }
    const end = offset + PAGE_MAX_CHARS
    return { url: page.url(), title: await page.title(), text: text.slice(offset, end), next: end < text.length ? end : null, downloads }
  }

  // ─── A person's control ─────────────────────────────────────────────────

  private take(who: string): Promise<{ controlledBy: string }> {
    // In the same queue as the co-worker's operations: the one running ends first, the next is refused.
    return this.exclusive(async () => {
      if (this.controlledBy && this.controlledBy !== who) throw new BrowserProblem(409, BROWSER_PROBLEM.held, 'another person has control of the browser')
      if (!this.controlledBy) {
        this.visited.clear()
        this.controlledBy = who
        this.see(this.page?.url())
        this.wake()
      }
      return { controlledBy: who }
    })
  }

  /** `who` absent: ee ends it (nobody was there any more). */
  private handBack(who: string | undefined): Promise<{ sites: SignedInSite[] }> {
    return this.exclusive(async () => {
      if (!this.controlledBy || (who !== undefined && this.controlledBy !== who)) throw new BrowserProblem(409, BROWSER_PROBLEM.held, 'you do not have control of the browser')
      const url = this.page?.url() ?? 'about:blank'
      const sites = await this.rememberSites(this.controlledBy)
      // Nothing typed stays in a form: other tabs close, the page is loaded afresh. Only then the co-worker may look.
      for (const p of this.ctx.pages()) if (p !== this.page) await p.close()
      if (this.page) {
        await this.page.goto('about:blank')
        if (hostOf(url)) await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS }).catch(() => undefined)
      }
      await this.saveSession()
      this.picture = { seq: this.picture.seq + 1, image: null }
      this.controlledBy = null
      this.wake()
      return { sites }
    })
  }

  private mayWatch(who: string): void {
    if (this.controlledBy && this.controlledBy !== who) throw new BrowserProblem(409, BROWSER_PROBLEM.held, 'another person has control of the browser')
  }

  /** The next picture after `after`, or the same one when nothing changed for a while. */
  private async frame(i: { person: string; after: number }): Promise<Frame> {
    this.mayWatch(i.person)
    await this.startCast()
    if (this.picture.seq <= i.after) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          this.waiting.delete(done)
          resolve()
        }
        const timer = setTimeout(done, FRAME_WAIT_MS)
        this.waiting.add(done)
      })
    }
    // Someone else may have taken control meanwhile.
    this.mayWatch(i.person)
    return { seq: this.picture.seq, image: this.picture.seq > i.after ? this.picture.image : null, url: this.page?.url() ?? 'about:blank', controlledBy: this.controlledBy }
  }

  private async input(i: { person: string; events: BrowserInputEvent[] }): Promise<{ ok: true }> {
    await this.startCast()
    const session = this.cast?.session
    if (!session) throw new BrowserProblem(409, BROWSER_PROBLEM.noPage, 'no page is open')
    for (const e of i.events) {
      if (this.controlledBy !== i.person) throw new BrowserProblem(409, BROWSER_PROBLEM.held, 'take control of the browser first')
      try {
        if (e.type === 'mouse') {
          await session.send('Input.dispatchMouseEvent', { type: ({ move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased' } as const)[e.action], x: e.x, y: e.y, button: e.button, clickCount: e.clicks, modifiers: e.modifiers })
        } else if (e.type === 'wheel') {
          await session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: e.x, y: e.y, deltaX: e.dx, deltaY: e.dy })
        } else if (e.type === 'key') {
          await session.send('Input.dispatchKeyEvent', { type: e.action === 'up' ? 'keyUp' : e.text ? 'keyDown' : 'rawKeyDown', key: e.key, code: e.code, windowsVirtualKeyCode: e.keyCode, modifiers: e.modifiers, ...(e.text && e.action === 'down' ? { text: e.text } : {}) })
        } else {
          await session.send('Input.insertText', { text: e.text })
        }
      } catch {
        // Never the event or Chromium's text about it: it may hold what the person typed.
        throw new BrowserProblem(502, BROWSER_PROBLEM.failed, 'the browser did not take that input')
      }
    }
    return { ok: true }
  }

  private async startCast(): Promise<void> {
    const page = this.page
    if (!page || this.cast?.page === page) return
    const session = await this.ctx.newCDPSession(page)
    if (this.page !== page || this.cast?.page === page) return void (await session.detach())
    this.cast = { page, session }
    session.on('Page.screencastFrame', (f) => {
      void session.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined)
      if (this.cast?.session !== session) return
      this.picture = { seq: this.picture.seq + 1, image: f.data }
      this.wake()
    })
    await session.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: VIEWPORT.width, maxHeight: VIEWPORT.height, everyNthFrame: 1 })
  }

  private wake(): void {
    for (const w of [...this.waiting]) w()
  }

  // ─── Pages, sites, sign-ins ─────────────────────────────────────────────

  private adopt(page: Page): void {
    this.page = page
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) this.see(f.url())
    })
    page.on('download', (d) => {
      // A file a person fetches while they have control is theirs, not the co-worker's.
      if (this.controlledBy) void d.cancel().catch(() => undefined)
      else this.held.push(d)
    })
    page.on('close', () => {
      if (this.cast?.page === page) this.cast = null
      if (this.page === page) this.page = this.ctx.pages().filter((p) => p !== page).at(-1) ?? null
    })
  }

  private see(url: string | undefined): void {
    const host = this.controlledBy === null ? null : hostOf(url ?? '')
    if (host) this.visited.add(host)
  }

  private async rememberSites(who: string): Promise<SignedInSite[]> {
    const parsed = signedInSites.safeParse(await this.stored('sites.json'))
    const known = parsed.success ? parsed.data : []
    const at = (this.d.now?.() ?? new Date()).toISOString()
    const added: SignedInSite[] = []
    for (const host of this.visited) {
      if ((await this.cookiesOf(host)).length > 0) added.push({ host, at, by: who })
    }
    await this.store('sites.json', [...known.filter((k) => !added.some((a) => a.host === k.host)), ...added])
    return added
  }

  private cookiesOf(host: string): Promise<Cookie[]> {
    return this.ctx.cookies([`https://${host}/`, `http://${host}/`])
  }

  private signOut(host: string): Promise<{ ok: true }> {
    return this.exclusive(async () => {
      if (this.controlledBy) throw new BrowserProblem(409, BROWSER_PROBLEM.held, 'a person has control of the browser right now')
      const page = this.page ?? (await this.ctx.newPage())
      if (hostOf(page.url()) === host) await page.goto('about:blank')
      for (const c of await this.cookiesOf(host)) await this.ctx.clearCookies({ name: c.name, domain: c.domain, path: c.path })
      const session = await this.ctx.newCDPSession(page)
      for (const scheme of ['https', 'http']) await session.send('Storage.clearDataForOrigin', { origin: `${scheme}://${host}`, storageTypes: 'all' })
      await session.detach()
      const parsed = signedInSites.safeParse(await this.stored('sites.json'))
      await this.store('sites.json', parsed.success ? parsed.data.filter((s) => s.host !== host) : [])
      await this.saveSession()
      return { ok: true }
    })
  }

  private async saveSession(): Promise<void> {
    await this.store('session-cookies.json', (await this.ctx.cookies()).filter((c) => c.expires === -1))
  }

  private async stored(name: string): Promise<unknown> {
    try {
      return JSON.parse(await readFile(join(this.d.profile, name), 'utf8'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      // eslint-disable-next-line preserve-caught-error -- a JSON error quotes the file, and the file holds sign-ins
      throw new Error(`the browser profile's ${name} is unreadable`)
    }
  }

  private async store(name: string, value: unknown): Promise<void> {
    const path = join(this.d.profile, name)
    await writeFile(`${path}.tmp`, JSON.stringify(value), { mode: 0o600 })
    await rename(`${path}.tmp`, path)
  }
}

const firstLine = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 300)

function tooLarge(): never {
  throw new BrowserProblem(413, BROWSER_PROBLEM.failed, `the file is larger than ${FILE_MAX_BYTES / 1024 / 1024} MB`)
}
function withinLimit(bytes: Buffer): Buffer {
  if (bytes.length > FILE_MAX_BYTES) tooLarge()
  return bytes
}
function decodedName(url: string): string {
  const last = new URL(url).pathname.split('/').pop() || 'download'
  try {
    return basename(decodeURIComponent(last))
  } catch {
    return last
  }
}

/** Playwright's own Chromium, headless, on this profile. The unit around it is the sandbox (service.ts). */
async function launchChromium(chromeDir: string): Promise<BrowserContext> {
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_CORE) as typeof import('playwright-core')
  return chromium.launchPersistentContext(chromeDir, {
    executablePath: CHROMIUM_EXECUTABLE,
    headless: true,
    chromiumSandbox: false,
    acceptDownloads: true,
    viewport: VIEWPORT,
    handleSIGTERM: false,
    args: ['--password-store=basic', '--disable-dev-shm-usage', '--disk-cache-dir=/tmp/browser-cache'],
  })
}

/** Uploads travel as base64 in JSON. */
const BODY_MAX = Math.ceil(FILE_MAX_BYTES * 1.4)

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > BODY_MAX) tooLarge()
    chunks.push(c as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    throw new BrowserProblem(400, BROWSER_PROBLEM.invalid, 'the request is not JSON')
  }
}

/** POST /<op> with a JSON body, on a unix socket only ee can open. */
export function workerServer(worker: Pick<BrowserWorker, 'run'>): Server {
  return createServer((req, res) => {
    const answer = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    void (async () => {
      const op = (req.url ?? '/').slice(1)
      if (req.method !== 'POST' || !Object.hasOwn(OPS, op)) return answer(404, { type: 'about:blank', title: 'not found' })
      try {
        answer(200, await worker.run(op as Op, await bodyOf(req)))
      } catch (err) {
        if (err instanceof BrowserProblem) return answer(err.status, { type: err.type, title: err.message })
        answer(500, { type: BROWSER_PROBLEM.failed, title: `the browser failed: ${firstLine(err)}` })
      }
    })()
  })
}

/** `ee browser-worker --profile <dir> --socket <path>`: runs until systemd stops the unit. */
export async function runBrowserWorker(profile: string, socket: string): Promise<void> {
  const worker = new BrowserWorker({ profile, launch: launchChromium })
  await worker.start()
  await rm(socket, { force: true })
  const server = workerServer(worker)
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(socket, resolve))
  process.once('SIGTERM', () => {
    server.close()
    void worker.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  })
}
