import { describe, expect, it } from 'vitest'
import { EeClient, PREVIEW_BUSY, PreviewBusyError, SOURCE_PROBLEM, SubstrateError, type EeStatus, type EeTransport, type PreviewView } from './client'

const view = (over: Partial<PreviewView> = {}): PreviewView => ({
  id: 'pv3f9a0c12be47',
  folderName: 'shop',
  state: 'installing',
  host: 'pv3f9a0c12be47.preview.os.example.com',
  url: 'https://pv3f9a0c12be47.preview.os.example.com/',
  script: null,
  startedAt: '2026-11-20T10:00:00.000Z',
  lastSeenAt: '2026-11-20T10:00:00.000Z',
  error: null,
  log: [],
  ...over,
})

const SETTINGS = { consoleHost: 'acme.eigenenterprise.app', publicHost: null, acmeEmail: null, callsHost: null }

function recording(answer: (method: string, path: string, body: unknown) => { status: number; data: unknown }) {
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const transport: EeTransport = async (method, path, body) => {
    calls.push({ method, path, body })
    return answer(method, path, body)
  }
  return { client: new EeClient(transport), calls }
}

describe('ee client: /v1/previews (the Drive app preview contract)', () => {
  it('speaks the five verbs with the contract bodies', async () => {
    const { client, calls } = recording((method) => ({
      status: method === 'POST' && calls.length === 1 ? 202 : 200,
      data: method === 'GET' && calls.at(-1)!.path === '/v1/previews' ? { previews: [view()] } : { preview: view() },
    }))
    const start = { id: 'pv3f9a0c12be47', tarball: '/s/previews/pv3f9a0c12be47-1.tar.gz', sha256: 'a'.repeat(64), folderName: 'shop', author: 'human:u1' }
    expect(await client.startPreview(start)).toEqual({ preview: view() })
    expect(await client.previews()).toEqual({ previews: [view()] })
    await client.preview('pv3f9a0c12be47')
    await client.previewSeen('pv3f9a0c12be47')
    await client.stopPreview('pv3f9a0c12be47', { author: 'human:u1' })
    expect(calls).toEqual([
      { method: 'POST', path: '/v1/previews', body: start },
      { method: 'GET', path: '/v1/previews', body: undefined },
      { method: 'GET', path: '/v1/previews/pv3f9a0c12be47', body: undefined },
      { method: 'POST', path: '/v1/previews/pv3f9a0c12be47/seen', body: {} },
      { method: 'DELETE', path: '/v1/previews/pv3f9a0c12be47', body: { author: 'human:u1' } },
    ])
  })

  it('409 urn:ee:preview_busy becomes a PreviewBusyError carrying the running preview', async () => {
    const running = view({ id: 'pv000000000001', folderName: 'blog', state: 'running' })
    const { client } = recording(() => ({ status: 409, data: { type: PREVIEW_BUSY, detail: 'another preview is running', running } }))
    const err = await client.startPreview({ id: 'pv3f9a0c12be47', tarball: '/t', sha256: 'a'.repeat(64), folderName: 'shop', author: 'human:u1' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PreviewBusyError)
    expect(err).toBeInstanceOf(SubstrateError)
    expect(err).toMatchObject({ status: 409, type: PREVIEW_BUSY, running })
  })

  it('a busy answer without the running preview is a contract breach, not a busy error', async () => {
    const { client } = recording(() => ({ status: 409, data: { type: PREVIEW_BUSY, detail: 'busy' } }))
    const err = await client.previews().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SubstrateError)
    expect(err).not.toBeInstanceOf(PreviewBusyError)
    expect((err as Error).message).toMatch(/without the running preview/)
  })

  it('an unknown id is a plain SubstrateError 404', async () => {
    const { client } = recording(() => ({ status: 404, data: { type: 'urn:ee:not_found', detail: 'no such preview' } }))
    await expect(client.preview('pv3f9a0c12be47')).rejects.toMatchObject({ status: 404, message: 'no such preview' })
  })
})

describe('ee client: domains and certificates (plan/domains-one-claim.md D1)', () => {
  it('addDomain returns the workload the host showed before', async () => {
    const { client, calls } = recording(() => ({ status: 200, data: { rev: 'r', reconcileError: null, replaced: 'site' } }))
    const out = await client.addDomain({ host: 'www.example.com', workload: 'shop', role: 'app', author: 'human:u1' })
    expect(out).toEqual({ rev: 'r', reconcileError: null, replaced: 'site' })
    expect(calls).toEqual([{ method: 'POST', path: '/v1/domains', body: { host: 'www.example.com', workload: 'shop', role: 'app', author: 'human:u1' } }])
  })

  it('retryCertificate posts the host (and who asked)', async () => {
    const { client, calls } = recording(() => ({ status: 200, data: { host: 'www.example.com', reloaded: true } }))
    expect(await client.retryCertificate('www.example.com', 'human:u1')).toEqual({ host: 'www.example.com', reloaded: true })
    expect(calls).toEqual([{ method: 'POST', path: '/v1/certificates/retry', body: { host: 'www.example.com', author: 'human:u1' } }])
  })

  it('a host ee does not serve is a 404 with ee’s plain sentence', async () => {
    const detail = 'this server does not serve x.example.com, so it has no certificate to retry; set the domain first'
    const { client } = recording(() => ({ status: 404, data: { type: 'urn:ee:error', detail } }))
    await expect(client.retryCertificate('x.example.com', 'human:u1')).rejects.toMatchObject({ status: 404, message: detail })
  })

  it('status carries callsHost and certificates as ee sends them', async () => {
    const certificates: EeStatus['certificates'] = [
      { host: 'eigenenterprise.app', state: 'failing', lastError: 'timeout', nextRetryAt: '2026-11-22T10:10:01.000Z', notAfter: null },
    ]
    const { client } = recording(() => ({
      status: 200,
      data: { settings: { consoleHost: 'os.example.com', publicHost: null, acmeEmail: null, callsHost: 'rtc.os.example.com' }, certificates },
    }))
    const s = await client.status()
    expect(s.settings.callsHost).toBe('rtc.os.example.com')
    expect(s.certificates).toEqual(certificates)
  })
})

describe('ee client: domain claims on a managed box (plan/domains-one-claim.md D4)', () => {
  it('status carries the claims the control plane sent, as ee sends them', async () => {
    const claims: EeStatus['claims'] = [
      { host: 'eigenenterprise.app', verified: false, txtName: '_ee-verify.eigenenterprise.app', txtValue: 'company-token' },
      { host: 'www.eigenenterprise.app', verified: true, txtName: '_ee-verify.www.eigenenterprise.app', txtValue: 'company-token' },
    ]
    const { client } = recording(() => ({ status: 200, data: { settings: SETTINGS, certificates: [], claims } }))
    expect((await client.status()).claims).toEqual(claims)
  })

  it('status: claims is null on a box that is not managed (or has received nothing yet)', async () => {
    const { client } = recording(() => ({ status: 200, data: { settings: SETTINGS, certificates: [], claims: null } }))
    expect((await client.status()).claims).toBeNull()
  })
})

describe('ee client: the hosted address (plan/hosted-address.md H5)', () => {
  const status = (top: Record<string, unknown>) =>
    recording(() => ({ status: 200, data: { settings: SETTINGS, certificates: [], claims: null, ...top } })).client.status()
  const hosted = { mailDomain: 'acme.eigenenterprise.app', siteHost: 'www.acme.eigenenterprise.app' }

  it('carries the top-level hostedAddress as ee sends it (ee/src/daemon.ts GET /v1/status)', async () => {
    expect((await status({ hostedAddress: hosted })).hostedAddress).toEqual(hosted)
  })

  it('null on a box without one, and on an older ee that does not send the field', async () => {
    expect((await status({ hostedAddress: null })).hostedAddress).toBeNull()
    expect((await status({})).hostedAddress).toBeNull()
  })

  it('a malformed hostedAddress fails loud (never guessed or dropped)', async () => {
    for (const bad of [
      'acme.eigenenterprise.app',
      { mailDomain: 'acme.eigenenterprise.app' },
      { ...hosted, extra: 1 },
      { mailDomain: 'https://acme.eigenenterprise.app', siteHost: hosted.siteHost },
      { mailDomain: hosted.mailDomain, siteHost: '' },
    ]) {
      await expect(status({ hostedAddress: bad })).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/hostedAddress/) })
    }
  })

  it('an empty status fails loud', async () => {
    const { client } = recording(() => ({ status: 200, data: null }))
    await expect(client.status()).rejects.toMatchObject({ status: 502 })
  })
})

describe('ee client: committing to an app’s repo (coreApi 1.1)', () => {
  it('grepSource repeats `text` per searched text; sourceFile sends `max` only when asked', async () => {
    const { client, calls } = recording(() => ({ status: 200, data: { files: [] } }))
    await client.grepSource({ name: 'gh-site', rev: 'c'.repeat(40), texts: ['Fast search', 'a&b'] })
    await client.sourceFile({ name: 'gh-site', rev: 'c'.repeat(40), path: 'src/a.js' })
    await client.sourceFile({ name: 'gh-site', rev: 'c'.repeat(40), path: 'src/a.js', max: 524288 })
    expect(calls.map((c) => c.path)).toEqual([
      `/v1/sources/grep?name=gh-site&rev=${'c'.repeat(40)}&text=Fast+search&text=a%26b`,
      `/v1/sources/file?name=gh-site&rev=${'c'.repeat(40)}&path=src%2Fa.js`,
      `/v1/sources/file?name=gh-site&rev=${'c'.repeat(40)}&path=src%2Fa.js&max=524288`,
    ])
  })

  it('commitSource and checkSourceWrite post the contract bodies', async () => {
    const { client, calls } = recording((_m, path) => ({ status: 200, data: path.endsWith('/commit') ? { commit: 'd'.repeat(40) } : { ok: true, message: null, denied: false } }))
    const commit = {
      name: 'gh-site',
      url: 'git@github.com:kindred/site.git',
      ref: 'main',
      deployKeyId: 'dk_' + 'a'.repeat(24),
      base: 'c'.repeat(40),
      files: [{ path: 'src/a.js', content: 'export const a = 1\n' }],
      message: 'SEO: retitle',
      author: { name: 'eigenEnterprise', email: 'ee@os.example.com' },
      coAuthor: { name: 'Ada', email: 'ada@example.com' },
    }
    expect(await client.commitSource(commit)).toEqual({ commit: 'd'.repeat(40) })
    const check = { name: 'gh-site', url: 'https://github.com/kindred/site.git', ref: 'main', token: 'ghs_x' }
    expect(await client.checkSourceWrite(check)).toEqual({ ok: true, message: null, denied: false })
    expect(calls).toEqual([
      { method: 'POST', path: '/v1/sources/commit', body: commit },
      { method: 'POST', path: '/v1/sources/write-check', body: check },
    ])
  })

  it('a refused commit is a SubstrateError carrying ee’s problem type', async () => {
    const { client } = recording(() => ({ status: 403, data: { type: SOURCE_PROBLEM.pushDenied, detail: 'the remote refused write access to main: marked as read only' } }))
    const err = await client
      .commitSource({ name: 'gh-site', url: 'https://github.com/kindred/site.git', ref: 'main', base: 'c'.repeat(40), files: [{ path: 'a', content: 'a' }], message: 'm', author: { name: 'e', email: 'e@x.y' } })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SubstrateError)
    expect(err).toMatchObject({ status: 403, type: 'urn:ee:push_denied' })
  })
})

describe('ee client: /v1/browser (the co-workers’ browser)', () => {
  it('reads the status and sends one operation to one co-worker’s browser', async () => {
    const { client, calls } = recording(() => ({ status: 200, data: { ok: true } }))
    await client.browser()
    await client.browserOp('cw1', 'open', { url: 'https://portal.example/' })
    expect(calls).toEqual([
      { method: 'GET', path: '/v1/browser', body: undefined },
      { method: 'POST', path: '/v1/browser/cw1/open', body: { url: 'https://portal.example/' } },
    ])
  })
})
