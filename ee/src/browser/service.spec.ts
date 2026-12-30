import { describe, expect, it } from 'vitest'
import { CHROMIUM_EXECUTABLE, PLAYWRIGHT_CORE } from '../capabilities.ts'
import { PreviewBox } from '../preview-test-box.ts'
import { BROWSER_BUSY, BROWSER_USER, BrowserService, browserRoute, type WorkerReply } from './service.ts'
import { BROWSER_PROBLEM } from './worker.ts'

const PROFILES = '/var/lib/ee/browser/profiles'
const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })

/** A box whose browser unit runs from systemd-run to systemctl stop. */
class BrowserBox extends PreviewBox {
  running = false
  linkedSites = false
  override async run(cmd: string, args: string[]) {
    this.commands.push([cmd, ...args])
    if (cmd === 'systemd-run') this.running = true
    if (cmd === 'systemctl' && args[0] === 'stop') this.running = false
    if (cmd === 'systemctl' && args[0] === 'is-active') return ok(this.running ? 'active\n' : 'inactive\n')
    if (cmd === 'ls') return ok([...new Set([...this.files.keys()].filter((f) => f.startsWith(`${PROFILES}/`)).map((f) => f.split('/')[6]!))].join('\n'))
    if (cmd === 'stat') return this.files.has(args.at(-1)!) ? ok(this.linkedSites ? 'symbolic link\n' : 'regular file\n') : { code: 1, stdout: '', stderr: '' }
    return ok()
  }
}

function setup(answer: (op: string, body: unknown) => WorkerReply | Promise<WorkerReply> = () => ({ status: 200, data: {} })) {
  const box = new BrowserBox()
  box.files.set(CHROMIUM_EXECUTABLE, 'x')
  box.files.set(PLAYWRIGHT_CORE, 'x')
  const events: Array<{ type: string; data: unknown }> = []
  const ops: string[] = []
  const svc = new BrowserService({
    sys: box,
    emit: async (type, _message, data) => void events.push({ type, data }),
    net: async () => ({ resolvConf: '/r', resolvTarget: '/etc/resolv.conf' }),
    call: async (op, body) => {
      if (!box.running) throw new Error('ECONNREFUSED')
      if (op !== 'status') ops.push(op)
      return answer(op, body)
    },
    waitMs: 2_000,
  })
  return { box, svc, events, ops }
}
const open = { url: 'https://portal.example/' }

describe('the browser unit', () => {
  it('runs as its own user with a memory cap in its own network, and sees only this co-worker’s profile', async () => {
    const { box, svc } = setup()
    await svc.run('cwA', 'open', open)
    const unit = box.ran('systemd-run')[0]!
    for (const p of [
      `User=${BROWSER_USER}`,
      'MemoryMax=1024M',
      'MemorySwapMax=0',
      'NetworkNamespacePath=/run/netns/ee-browser',
      'NoNewPrivileges=yes',
      'TemporaryFileSystem=/var/lib/ee:ro',
      `BindPaths=${PROFILES}/cwA`,
    ]) expect(unit).toContain(p)
    expect(unit.find((a) => a.startsWith('InaccessiblePaths='))).toContain('-/etc/ee')
    expect(box.ran('install')[0]).toEqual(['install', '-d', '-m', '0700', '-o', BROWSER_USER, '-g', BROWSER_USER, `${PROFILES}/cwA`])
  })

  it('says so when the server has no browser installed', async () => {
    const { box, svc } = setup()
    box.files.delete(CHROMIUM_EXECUTABLE)
    await expect(svc.run('cwA', 'open', open)).rejects.toMatchObject({ status: 503, type: 'urn:ee:browser_unavailable' })
    expect((await svc.status()).active).toBeNull()
  })

  it('takes no co-worker id that could leave the profiles directory', async () => {
    const { svc } = setup()
    await expect(svc.run('../other', 'open', open)).rejects.toMatchObject({ status: 400 })
  })
})

describe('one browser at a time', () => {
  it('the second co-worker waits, is told its place, and gets it once it is free', async () => {
    const { svc } = setup()
    await svc.run('cwA', 'open', open)
    await expect(svc.run('cwB', 'open', open)).rejects.toMatchObject({ type: BROWSER_BUSY, message: expect.stringContaining('number 1 in line') })
    expect((await svc.status()).waiting).toEqual([])
    await svc.run('cwA', 'close', {})
    await svc.run('cwB', 'open', open)
    expect((await svc.status()).active?.coworker).toBe('cwB')
  })

  it('a person is told at once, without waiting in line', async () => {
    const { box, svc } = setup()
    await svc.run('cwA', 'open', open)
    const before = box.clock
    await expect(svc.run('cwB', 'take', { person: 'p1', url: open.url })).rejects.toMatchObject({ type: BROWSER_BUSY })
    expect(box.clock).toBe(before)
  })

  it('closes when idle; watching does not keep it open', async () => {
    const { box, svc, events } = setup()
    await svc.run('cwA', 'open', open)
    box.clock += 4 * 60_000
    await svc.run('cwA', 'frame', { person: 'p1', after: 0 })
    await svc.sweep()
    expect(box.running).toBe(true)
    box.clock += 61_000
    await svc.sweep()
    expect(box.running).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'browser.stopped', data: { coworker: 'cwA' } })
  })

  it('a browser that died says so and frees the place', async () => {
    const { box, svc } = setup()
    await svc.run('cwA', 'open', open)
    box.running = false
    await expect(svc.run('cwA', 'read', {})).rejects.toMatchObject({ type: BROWSER_PROBLEM.failed })
    expect((await svc.status()).active).toBeNull()
  })
})

describe('a person signs a co-worker in', () => {
  it('starts at the page it asked for; the request is gone after the hand-back', async () => {
    const { svc, ops, events } = setup()
    await svc.run('cwA', 'request-sign-in', { url: open.url, reason: 'The invoices' })
    expect((await svc.status()).coworkers[0]).toMatchObject({ coworker: 'cwA', request: { url: open.url, reason: 'The invoices' } })
    await svc.run('cwA', 'take', { person: 'p1' })
    expect(ops).toEqual(['open', 'take'])
    expect((await svc.status()).active?.controlledBy).toBe('p1')
    await expect(svc.run('cwA', 'close', {})).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    await expect(svc.run('cwA', 'take', { person: 'p2' })).rejects.toMatchObject({ type: BROWSER_PROBLEM.held })
    await svc.run('cwA', 'hand-back', { person: 'p1' })
    expect(await svc.status()).toMatchObject({ active: { controlledBy: null }, coworkers: [] })
    expect(events.map((e) => e.type)).toEqual(['browser.started', 'browser.control_taken', 'browser.control_returned'])
  })

  it('goes to the page it asked for also when it has another one open', async () => {
    const opened: unknown[] = []
    const { svc } = setup((op, body) => {
      if (op === 'open') opened.push(body)
      return { status: 200, data: {} }
    })
    await svc.run('cwA', 'open', { url: 'https://other.example/' })
    await svc.run('cwA', 'request-sign-in', { url: open.url, reason: 'The invoices' })
    await svc.run('cwA', 'take', { person: 'p1' })
    expect(opened.at(-1)).toEqual(open)
  })

  it('a person who left gives control back after a while, then the browser closes', async () => {
    const { box, svc, ops } = setup()
    await svc.run('cwA', 'take', { person: 'p1', url: open.url })
    box.clock += 6 * 60_000
    await svc.sweep()
    expect(box.running).toBe(true)
    box.clock += 10 * 60_000
    await svc.sweep()
    expect(ops.at(-1)).toBe('hand-back')
    expect(box.running).toBe(false)
  })

  it('what a person types never reaches the journal, also when it fails', async () => {
    const { svc, events } = setup((op) => (op === 'input' ? { status: 502, data: { type: BROWSER_PROBLEM.failed, title: 'the browser did not take that input' } } : { status: 200, data: {} }))
    await svc.run('cwA', 'take', { person: 'p1', url: open.url })
    const err = await svc.run('cwA', 'input', { person: 'p1', events: [{ type: 'text', text: 'hunter2' }] }).catch((e: Error) => e)
    expect(JSON.stringify([events, String(err)])).not.toContain('hunter2')
  })
})

describe('signed-in sites', () => {
  const sites = JSON.stringify([{ host: 'portal.example', at: '2026-12-30T10:00:00Z', by: 'p1' }])

  it('are listed while the browser is closed; signing out everywhere deletes the profile', async () => {
    const { box, svc } = setup()
    box.files.set(`${PROFILES}/cwA/sites.json`, sites)
    expect((await svc.status()).coworkers).toEqual([{ coworker: 'cwA', sites: JSON.parse(sites), request: null }])
    await svc.run('cwA', 'sign-out', {})
    expect((await svc.status()).coworkers).toEqual([])
  })

  it('a list the sandboxed user damaged or replaced by a link is refused, never followed or repeated', async () => {
    const { box, svc } = setup()
    box.files.set(`${PROFILES}/cwA/sites.json`, 'SECRET {')
    await expect(svc.status()).rejects.toThrow(/damaged/)
    await expect(svc.status()).rejects.not.toThrow(/SECRET/)
    box.files.set(`${PROFILES}/cwA/sites.json`, sites)
    box.linkedSites = true
    await expect(svc.status()).rejects.toThrow(/damaged/)
  })
})

describe('browserRoute', () => {
  it('serves its own verbs and leaves the others alone', async () => {
    const { svc } = setup()
    expect(await browserRoute(svc, 'GET /v1/browser', async () => null)).toMatchObject({ status: 200, data: { active: null } })
    expect(await browserRoute(svc, 'POST /v1/browser/cwA/read', async () => ({}))).toMatchObject({ status: 409, data: { type: BROWSER_PROBLEM.noPage } })
    expect(await browserRoute(svc, 'POST /v1/browser/cwA/format-disk', async () => ({}))).toMatchObject({ status: 404 })
    expect(await browserRoute(svc, 'GET /v1/previews', async () => null)).toBeNull()
  })
})
