import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserContext } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { BROWSER_PROBLEM, BrowserWorker, dispositionName, webUrl } from './worker.ts'

/** Chromium as the worker sees it: one page with a password field. */
class FakePage {
  at = 'about:blank'
  gone: string[] = []
  password = ''
  type = 'text'
  filled: string[] = []
  facts = { role: 'textbox', name: 'Note', tag: 'input', type: 'text', href: '', form: null, clickPosts: false, enterPosts: false, near: 'a' }
  handlers = new Map<string, (arg: never) => void>()
  frame = { url: () => this.at, locator: () => ({ evaluateAll: async (_fn: unknown, was?: string[]) => {
    if (was) return void (this.password = was[0]!)
    const value = this.password
    this.password = ''
    return [value]
  } }) }
  on(name: string, fn: (arg: never) => void) {
    this.handlers.set(name, fn)
  }
  url = () => this.at
  title = async () => 'Portal'
  frames = () => [this.frame]
  mainFrame = () => this.frame
  waitForTimeout = async () => undefined
  waitForLoadState = async () => undefined
  ariaSnapshot = async () => `- textbox "Password" [ref=e2]: ${this.password}`
  async goto(url: string) {
    this.gone.push(url)
    this.at = url
    this.handlers.get('framenavigated')?.(this.frame as never)
  }
  locator = () => ({
    evaluate: async () => ({ ...this.facts }),
    getAttribute: async () => this.type,
    fill: async (text: string) => void this.filled.push(text),
    click: async () => undefined,
  })
}

async function start(sendFails = false) {
  const page = new FakePage()
  const sent: unknown[] = []
  const cookies = [{ name: 's', value: 'v', domain: 'portal.example', path: '/', expires: -1 }]
  const ctx = {
    on: () => undefined,
    pages: () => [page],
    newPage: async () => page,
    cookies: async () => cookies,
    addCookies: async () => undefined,
    newCDPSession: async () => ({
      on: () => undefined,
      detach: async () => undefined,
      send: async (method: string, params: unknown) => {
        if (method.startsWith('Input.')) {
          if (sendFails) throw new Error(`bad ${JSON.stringify(params)}`)
          sent.push(params)
        }
      },
    }),
    close: async () => undefined,
  }
  const profile = await mkdtemp(join(tmpdir(), 'ee-browser-'))
  const worker = new BrowserWorker({ profile, launch: async () => ctx as unknown as BrowserContext, now: () => new Date('2026-12-30T10:00:00Z') })
  await worker.start()
  await worker.run('open', { url: 'https://portal.example/' })
  return { worker, page, sent, profile }
}
const PAGE = 'https://portal.example/'
const MARK = 'a'.repeat(64)
const seen = async (w: BrowserWorker, ref: string) => ((await w.run('inspect', { page: PAGE, ref })) as { seen: string }).seen
const typed = { person: 'p1', events: [{ type: 'text', text: 'hunter2' }] }

describe('while a person has control', () => {
  it('the co-worker sees nothing and does nothing', async () => {
    const { worker, page } = await start()
    await worker.run('take', { person: 'p1' })
    const visits = page.gone.length
    for (const [op, body] of [
      ['read', {}],
      ['open', { url: 'https://other.example/' }],
      ['inspect', { page: PAGE, ref: 'e1' }],
      ['click', { page: PAGE, ref: 'e1', seen: MARK }],
      ['type', { page: PAGE, ref: 'e1', seen: MARK, text: 'x' }],
      ['choose', { page: PAGE, ref: 'e1', seen: MARK, option: 'x' }],
      ['upload', { page: PAGE, ref: 'e1', name: 'a', mime: '', data: '' }],
      ['download', {}],
      ['sign-out', { site: 'portal.example' }],
    ] as const) {
      await expect(worker.run(op, body), op).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    }
    expect(page.gone).toHaveLength(visits)
    expect(page.filled).toEqual([])
  })

  it('nobody else sees the picture, types or hands back', async () => {
    const { worker, sent } = await start()
    await worker.run('take', { person: 'p1' })
    await expect(worker.run('frame', { person: 'p2', after: 0 })).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    await expect(worker.run('input', { ...typed, person: 'p2' })).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    await expect(worker.run('hand-back', { person: 'p2' })).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    await expect(worker.run('take', { person: 'p2' })).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    expect(sent).toEqual([])
  })

  it('the hand-back loads the page afresh first, and keeps the site, never what was typed', async () => {
    const { worker, page, sent, profile } = await start()
    await worker.run('take', { person: 'p1' })
    await worker.run('input', typed)
    expect(sent).toEqual([{ text: 'hunter2' }])
    const out = await worker.run('hand-back', { person: 'p1' })
    expect(out).toEqual({ sites: [{ host: 'portal.example', at: '2026-12-30T10:00:00.000Z', by: 'p1' }] })
    expect(page.gone.slice(-2)).toEqual(['about:blank', PAGE])
    for (const f of (await readdir(profile)).filter((n) => n.endsWith('.json'))) expect(await readFile(join(profile, f), 'utf8')).not.toContain('hunter2')
    await expect(worker.run('read', {})).resolves.toMatchObject({ url: PAGE })
  })
})

describe('what a person types', () => {
  it('is refused without control', async () => {
    const { worker, sent } = await start()
    await expect(worker.run('input', typed)).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    expect(sent).toEqual([])
  })

  it('is in no error, neither a rejected event nor a failed one', async () => {
    const { worker } = await start(true)
    await worker.run('take', { person: 'p1' })
    for (const body of [typed, { person: 'p1', events: [{ type: 'text', text: 'hunter2', extra: 'hunter2' }] }]) {
      const err = await worker.run('input', body).catch((e: Error) => e)
      expect(err).toBeInstanceOf(Error)
      expect(String(err)).not.toContain('hunter2')
    }
  })
})

describe('the co-worker', () => {
  it('reads password fields as empty, and leaves them as they were', async () => {
    const { worker, page } = await start()
    page.password = 'hunter2'
    expect(JSON.stringify(await worker.run('read', {}))).not.toContain('hunter2')
    expect(page.password).toBe('hunter2')
  })

  it('fills no password field', async () => {
    const { worker, page } = await start()
    page.type = 'PASSWORD'
    await expect(worker.run('type', { page: PAGE, ref: 'e2', seen: await seen(worker, 'e2'), text: 'x' })).rejects.toMatchObject({ status: 403 })
    expect(page.filled).toEqual([])
  })

  it('acts only on the page it read (an approval may come after the page changed)', async () => {
    const { worker, page } = await start()
    await expect(worker.run('type', { page: 'https://portal.example/old', ref: 'e2', seen: await seen(worker, 'e2'), text: 'x' })).rejects.toMatchObject({ type: BROWSER_PROBLEM.element })
    expect(page.filled).toEqual([])
    await worker.run('type', { page: PAGE, ref: 'e2', seen: await seen(worker, 'e2'), text: 'x' })
    expect(page.filled).toEqual(['x'])
  })
})

describe('an act on a judged element', () => {
  it('is refused when the element became another one; the text around it may change', async () => {
    const { worker, page } = await start()
    const mark = await seen(worker, 'e2')
    page.facts.near = 'a minute later'
    await worker.run('type', { page: PAGE, ref: 'e2', seen: mark, text: 'x' })
    page.facts.name = 'Delete everything'
    for (const [op, more] of [['click', {}], ['type', { text: 'y' }], ['choose', { option: 'y' }]] as const) {
      await expect(worker.run(op, { page: PAGE, ref: 'e2', seen: mark, ...more }), op).rejects.toMatchObject({ type: BROWSER_PROBLEM.element })
    }
    expect(page.filled).toEqual(['x'])
  })
})

describe('addresses and names', () => {
  it('opens http and https only, without a password in the address', () => {
    expect(webUrl('https://a.example')).toBe('https://a.example/')
    for (const bad of ['file:///etc/passwd', 'chrome://version', 'javascript:alert(1)', 'https://u:p@a.example/', 'nonsense']) expect(() => webUrl(bad), bad).toThrow()
  })

  it('takes a file’s name without any path', () => {
    expect(dispositionName(`attachment; filename*=UTF-8''..%2F..%2FRechnung%201.pdf`)).toBe('Rechnung 1.pdf')
    expect(dispositionName('attachment; filename="/etc/passwd"')).toBe('passwd')
    expect(dispositionName(undefined)).toBeNull()
  })
})
