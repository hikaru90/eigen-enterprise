import { describe, expect, it, vi } from 'vitest'
import { cloudNoticeItems, memoryCloudNoticeStore, NOT_OPERATOR_WAIT_MS, pullCloudNotices, type CloudNotice, type CloudNoticeDeps, type PullState } from './pull'

const CLOUD = 'https://cloud.example.com'
const NOW = new Date('2026-12-28T12:00:00.000Z')

const notice = (n: number, over: Partial<CloudNotice> = {}): CloudNotice => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  tone: 'good',
  title: `Notice ${n}`,
  detail: `detail ${n}`,
  href: `${CLOUD}/ops/companies/${n}`,
  createdAt: new Date(NOW.getTime() - (10 - n) * 60_000).toISOString(),
  ...over,
})

function setup(opts: { config?: boolean } = {}) {
  const store = memoryCloudNoticeStore()
  let answer: (url: string) => Response = () => Response.json({ notices: [] })
  const calls: Array<{ url: string; init?: RequestInit }> = []
  let now = NOW
  const pushes: Array<{ userId: string; payload: { title: string; body: string; url: string; tag: string } }> = []
  const deps: CloudNoticeDeps = {
    config: () => (opts.config === false ? null : { apiBase: CLOUD, token: 't'.repeat(40) }),
    fetch: vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return answer(String(url))
    }) as unknown as typeof fetch,
    store,
    recipients: async () => ['owner', 'admin'],
    push: vi.fn(async (userId, payload) => void pushes.push({ userId, payload })),
    now: () => now,
  }
  const state: PullState = { waitUntil: null }
  return { deps, store, calls, pushes, state, setAnswer: (a: typeof answer) => (answer = a), setNow: (d: Date) => (now = d) }
}

describe('operator notices: the pull (Contract C)', () => {
  it('off without EE_DOMAINS_* (a self-hosted server asks nothing)', async () => {
    const s = setup({ config: false })
    expect(await pullCloudNotices(s.deps, s.state)).toEqual({ status: 'off' })
    expect(s.calls).toHaveLength(0)
  })

  it('asks with the bearer token and an empty after first, then a millisecond before the newest stored', async () => {
    const s = setup()
    s.setAnswer(() => Response.json({ notices: [notice(1), notice(2)] }))
    expect(await pullCloudNotices(s.deps, s.state)).toMatchObject({ status: 'pulled', added: 2 })
    expect(s.calls[0]!.url).toBe(`${CLOUD}/api/ops/v1/notices?after=`)
    expect((s.calls[0]!.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${'t'.repeat(40)}`)
    s.setAnswer(() => Response.json({ notices: [notice(2)] }))
    await pullCloudNotices(s.deps, s.state)
    const after = new URL(s.calls[1]!.url).searchParams.get('after')
    expect(after).toBe(new Date(Date.parse(notice(2).createdAt) - 1).toISOString())
  })

  it('stores each notice once (dedupe by Cloud id) and pushes only the new ones, to the owner and every admin', async () => {
    const s = setup()
    s.setAnswer(() => Response.json({ notices: [notice(1, { tone: 'problem' })] }))
    await pullCloudNotices(s.deps, s.state)
    s.setAnswer(() => Response.json({ notices: [notice(1, { tone: 'problem' }), notice(2)] }))
    expect(await pullCloudNotices(s.deps, s.state)).toMatchObject({ status: 'pulled', added: 1 })
    expect(s.store.rows.map((r) => r.cloudId)).toEqual([notice(1).id, notice(2).id])
    expect(s.pushes.map((p) => [p.userId, p.payload.tag])).toEqual([
      ['owner', `cloud:${notice(1).id}`],
      ['admin', `cloud:${notice(1).id}`],
      ['owner', `cloud:${notice(2).id}`],
      ['admin', `cloud:${notice(2).id}`],
    ])
    // The push opens the app's own link, which answers with Cloud's href.
    expect(s.pushes[0]!.payload).toEqual({ title: 'Notice 1', body: 'detail 1', url: `/notices/cloud/${notice(1).id}`, tag: `cloud:${notice(1).id}` })
  })

  it('a backlog older than a day goes into the bell without a push', async () => {
    const s = setup()
    s.setAnswer(() => Response.json({ notices: [notice(1, { createdAt: '2026-12-20T00:00:00.000Z' }), notice(2)] }))
    expect(await pullCloudNotices(s.deps, s.state)).toMatchObject({ added: 2 })
    expect(s.pushes.map((p) => p.payload.tag)).toEqual([`cloud:${notice(2).id}`, `cloud:${notice(2).id}`])
  })

  it('404 not_operator: no further question for 6 hours, then again', async () => {
    const s = setup()
    s.setAnswer(() => Response.json({ error: 'not_operator' }, { status: 404 }))
    expect(await pullCloudNotices(s.deps, s.state)).toEqual({ status: 'not_operator', until: new Date(NOW.getTime() + NOT_OPERATOR_WAIT_MS).toISOString() })
    s.setNow(new Date(NOW.getTime() + NOT_OPERATOR_WAIT_MS - 1))
    expect((await pullCloudNotices(s.deps, s.state)).status).toBe('waiting')
    expect(s.calls).toHaveLength(1)
    s.setNow(new Date(NOW.getTime() + NOT_OPERATOR_WAIT_MS))
    s.setAnswer(() => Response.json({ notices: [] }))
    expect((await pullCloudNotices(s.deps, s.state)).status).toBe('pulled')
    expect(s.calls).toHaveLength(2)
  })

  it('any other failure throws (logged by the ticker, asked again next minute): another 404, a 5xx, a malformed list', async () => {
    const s = setup()
    s.setAnswer(() => new Response('not found', { status: 404 }))
    await expect(pullCloudNotices(s.deps, s.state)).rejects.toThrow('404')
    s.setAnswer(() => new Response('oops', { status: 502 }))
    await expect(pullCloudNotices(s.deps, s.state)).rejects.toThrow('502')
    s.setAnswer(() => Response.json({ notices: [{ ...notice(1), href: 'http://cloud.example.com/x' }] }))
    await expect(pullCloudNotices(s.deps, s.state)).rejects.toThrow(/not a notice list/)
    s.setAnswer(() => Response.json({ notices: [{ ...notice(1), tone: 'meh' }] }))
    await expect(pullCloudNotices(s.deps, s.state)).rejects.toThrow(/not a notice list/)
    expect(s.state.waitUntil).toBeNull()
    expect(s.store.rows).toHaveLength(0)
  })

  it('a failed push is collected, the others still go', async () => {
    const s = setup()
    vi.mocked(s.deps.push).mockRejectedValueOnce(new Error('no device'))
    s.setAnswer(() => Response.json({ notices: [notice(1)] }))
    const r = await pullCloudNotices(s.deps, s.state)
    expect(r).toMatchObject({ status: 'pulled', added: 1, pushErrors: ['owner: no device'] })
    expect(vi.mocked(s.deps.push)).toHaveBeenCalledTimes(2)
  })

  it('the bell: the last 14 days, newest first, kind cloud, problem = urgent, the in-app link', async () => {
    const s = setup()
    s.setAnswer(() => Response.json({ notices: [notice(1, { tone: 'problem' }), notice(2), notice(3, { createdAt: '2026-12-01T00:00:00.000Z' })] }))
    await pullCloudNotices(s.deps, s.state)
    const items = await cloudNoticeItems({ store: s.store, now: () => NOW })
    expect(items.map((i) => [i.key, i.kind, i.urgent, i.href])).toEqual([
      [`cloud:${notice(2).id}`, 'cloud', false, `/notices/cloud/${notice(2).id}`],
      [`cloud:${notice(1).id}`, 'cloud', true, `/notices/cloud/${notice(1).id}`],
    ])
  })
})
