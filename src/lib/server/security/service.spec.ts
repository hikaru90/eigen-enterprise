import type { SecurityStore } from './store'
import { describe, expect, it, vi } from 'vitest'
import { securityStatusSchema } from '$lib/security/types'
import { runSecurityChecks, securityInboxItems, securityView, type SecurityDeps } from './service'
import { settle, type CheckState } from './state'
import { fineSources, NOW } from './test-fixtures'

function setup(over: Partial<SecurityDeps> = {}) {
  let checks = new Map<string, CheckState>()
  const store: SecurityStore = {
    claimRun: vi.fn(async () => true),
    releaseRun: vi.fn(async () => {}),
    saveRun: vi.fn(async (results, now) => {
      const changes = results.map((r) => settle(checks.get(r.id) ?? null, r, now))
      checks = new Map(changes.map((c) => [c.state.checkId, c.state]))
      return changes.filter((c) => c.announce).map((c) => c.state)
    }),
    read: async () => ({ checks: [...checks.values()], history: [], finishedAt: NOW, running: false }),
    announced: async () => [],
    accept: async () => true,
    undoAccept: async () => true,
  }
  const push = vi.fn(async (_userId: string, _payload: { title: string; body: string }): Promise<unknown> => null)
  const deps: SecurityDeps = {
    store,
    sources: () => fineSources({ consoleHttp: async () => 'plain', openJoin: async () => true, keys: async () => Promise.reject(new Error('down')) }),
    admins: async () => [
      { id: 'ana', locale: 'de' },
      { id: 'ben', locale: 'en' },
    ],
    push,
    names: async () => new Map([['ana', 'Ana']]),
    now: () => NOW,
    ...over,
  }
  return { deps, store, push, checks: () => checks }
}

describe('runSecurityChecks', () => {
  it('tells every admin about a new critical finding in their language, once', async () => {
    const t = setup()
    expect(await runSecurityChecks(t.deps, 'daily')).toEqual({ announced: ['console_https'], pushErrors: [] })
    expect(t.push.mock.calls.map(([id, p]) => [id, p.title])).toEqual([
      ['ana', 'Kritischer Sicherheitsbefund'],
      ['ben', 'Critical security finding'],
    ])
    await runSecurityChecks(t.deps, 'daily')
    expect(t.push).toHaveBeenCalledTimes(2)
  })

  it('a failed push does not stop the others', async () => {
    const t = setup()
    t.push.mockRejectedValueOnce(new Error('gone'))
    expect(await runSecurityChecks(t.deps, 'manual')).toMatchObject({ pushErrors: ['ana: gone'] })
    expect(t.push).toHaveBeenCalledTimes(2)
  })

  it('daily asks for a run only a day after the last one; by hand any time; not while one is going on', async () => {
    const t = setup()
    await runSecurityChecks(t.deps, 'daily')
    expect(t.store.claimRun).toHaveBeenLastCalledWith(NOW, new Date('2026-12-06T06:00:00.000Z'))
    await runSecurityChecks(t.deps, 'manual')
    expect(t.store.claimRun).toHaveBeenLastCalledWith(NOW, undefined)
    vi.mocked(t.store.claimRun).mockResolvedValueOnce(false)
    expect(await runSecurityChecks(t.deps, 'manual')).toBeNull()
  })

  it('waits for the company to have an owner, and gives the lease back when saving fails', async () => {
    const nobody = setup({ admins: async () => [] })
    expect(await runSecurityChecks(nobody.deps, 'daily')).toBeNull()
    expect(nobody.store.claimRun).not.toHaveBeenCalled()
    const broken = setup()
    vi.mocked(broken.store.saveRun).mockRejectedValueOnce(new Error('db'))
    await expect(runSecurityChecks(broken.deps, 'manual')).rejects.toThrow('db')
    expect(broken.store.releaseRun).toHaveBeenCalled()
  })
})

describe('securityView', () => {
  it('critical first, unknown counted on its own, lists of public things not counted as ok', async () => {
    const t = setup()
    await runSecurityChecks(t.deps, 'manual')
    const view = securityStatusSchema.parse(await securityView(t.deps, 'en'))
    expect(view.checks.slice(0, 4).map((c) => [c.id, c.status])).toEqual([
      ['console_https', 'critical'],
      ['members_open_join', 'attention'],
      ['keys_unused', 'unknown'],
      ['keys_admin', 'unknown'],
    ])
    const ok = view.checks.filter((c) => c.status === 'ok')
    expect(view.counts).toEqual({ critical: 1, attention: 1, unknown: 2, ok: ok.filter((c) => !c.listing).length, accepted: 0 })
  })

  it('an accepted finding counts only as accepted, with who and why', async () => {
    const t = setup()
    await runSecurityChecks(t.deps, 'manual')
    const row = t.checks().get('members_open_join')!
    Object.assign(row, { acceptedAt: NOW, acceptedBy: 'ana', acceptedNote: 'a public community' })
    const view = await securityView(t.deps, 'de')
    expect(view.counts).toMatchObject({ attention: 0, accepted: 1 })
    expect(view.checks.find((c) => c.id === 'members_open_join')!.accepted).toEqual({ at: NOW.toISOString(), by: 'Ana', note: 'a public community' })
    // Its source fails next time: could not check, not "accepted".
    row.status = 'unknown'
    row.code = 'unknown'
    expect((await securityView(t.deps, 'de')).counts).toMatchObject({ unknown: 3, accepted: 0 })
  })
})

it('the bell item is new again only when it was announced again', async () => {
  const t = setup()
  await runSecurityChecks(t.deps, 'manual')
  const [item] = securityInboxItems([t.checks().get('console_https')!], 'en')
  expect(item).toMatchObject({ key: `security:console_https:${NOW.toISOString()}`, kind: 'security', href: '/settings/security' })
})
