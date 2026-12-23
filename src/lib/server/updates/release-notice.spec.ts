import { describe, expect, it, vi } from 'vitest'
import { RELEASE_LOOKUP_MS, releaseInboxItem, releaseNoticeTick, UPDATES_HREF, type AnnouncedRelease, type ReleaseNotice, type ReleaseNoticeDeps } from './release-notice'
import { WHATS_NEW_HREF } from './upgrade-notice'

const NEW: AnnouncedRelease = { release: 'eigenenterprise-0.5.52-0123456789ab', version: '0.5.52', state: 'newer' }
const NOW = new Date('2026-12-23T12:00:00.000Z')
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
const plan = (minutes: number, over: Partial<{ release: string; version: string }> = {}) => ({ release: NEW.release, version: NEW.version, installsAt: later(minutes).toISOString(), ...over })

type Server = Awaited<ReturnType<ReleaseNoticeDeps['server']>>
type Row = { version: string; installsAt: string | null; withdrawn: boolean }

/** release_notices in memory, and what ee and the release source say (`s`, changed by the test). */
function fake(o: { managed?: boolean; plan?: Server['plan']; latest?: AnnouncedRelease | null; push?: ReleaseNoticeDeps['push'] } = {}) {
  const s = { managed: o.managed ?? false, plan: o.plan ?? null, latest: o.latest === undefined ? NEW : o.latest, eeDown: false }
  const rows = new Map<string, Row>()
  const push = vi.fn(o.push ?? (async () => ({ sent: 1 })))
  const latest = vi.fn(async () => s.latest)
  const deps: ReleaseNoticeDeps = {
    appVersion: '0.5.51',
    server: async () => {
      if (s.eeDown) throw new Error('ee is not reachable')
      return { managed: s.managed, plan: s.plan }
    },
    latest,
    open: async (release, version, installsAt) => {
      const isNew = !rows.has(release)
      rows.set(release, { version, installsAt, withdrawn: false })
      return isNew
    },
    withdraw: async (which) => {
      for (const [release, row] of rows) if ('hosted' in which ? row.installsAt !== null : release !== which.keep) row.withdrawn = true
    },
    recipients: async () => ['owner-1', 'admin-1'],
    push,
  }
  const open = (): ReleaseNotice | null => {
    const [release, row] = [...rows].findLast(([, r]) => !r.withdrawn) ?? []
    return release && row ? { release, version: row.version, installsAt: row.installsAt, noticedAt: NOW.toISOString() } : null
  }
  const bell = (now: Date, canUpdate: boolean, appVersion = '0.5.51') => releaseInboxItem(open(), { appVersion, now, canUpdate })
  return { deps, s, rows, push, latest, open, bell, tick: releaseNoticeTick(deps) }
}

describe('a self-hosted server (wish 9641ea7f): one push per new release to owner and admins', () => {
  it('pushes the owner and every admin once, with a link to Settings → Updates; it never says it installs by itself', async () => {
    const f = fake()
    expect(await f.tick(NOW)).toEqual({ release: NEW.release, notified: 2, errors: [] })
    expect(f.push).toHaveBeenCalledTimes(2)
    expect(f.push).toHaveBeenCalledWith('owner-1', {
      title: 'eigenEnterprise version 0.5.52 released',
      body: 'Settings → Updates installs it (a safety copy first, rollback stays possible).',
      url: UPDATES_HREF,
      tag: `release:${NEW.release}`,
    })
    const item = f.bell(NOW, true)!
    expect(item).toMatchObject({ detail: 'Install it in Settings → Updates', href: UPDATES_HREF })
    for (const text of [f.push.mock.calls[0]![1].body, item.detail]) expect(text).not.toMatch(/by itself|being installed/)
  })

  it('looks at the release source once an hour, not every minute, and never repeats an announced release', async () => {
    const f = fake()
    await f.tick(NOW)
    await f.tick(later(1))
    await f.tick(later(59))
    expect(f.latest).toHaveBeenCalledTimes(1)
    expect(await f.tick(new Date(NOW.getTime() + RELEASE_LOOKUP_MS))).toBeNull()
    expect(f.latest).toHaveBeenCalledTimes(2)
    expect(f.push).toHaveBeenCalledTimes(2)
  })

  it.each(['installed', 'older', 'rebuild'] as const)('says nothing when the newest release is %s', async (state) => {
    const f = fake({ latest: { ...NEW, state } })
    expect(await f.tick(NOW)).toBeNull()
    expect(f.rows.size).toBe(0)
  })

  it('says nothing when no release could be looked up (an update is running)', async () => {
    expect(await fake({ latest: null }).tick(NOW)).toBeNull()
  })

  it('a push that fails for one person is reported, the others still get theirs, and the release is not retried', async () => {
    const f = fake({ push: async (id) => { if (id === 'owner-1') throw new Error('push service 500') ; return { sent: 1 } } })
    expect(await f.tick(NOW)).toEqual({ release: NEW.release, notified: 1, errors: ['owner-1: push service 500'] })
    expect(await f.tick(later(60))).toBeNull()
  })
})

describe('a hosted server: the planned update, for everyone', () => {
  it('announces the plan once, says roughly when it installs by itself, never asks the network and never says to install it', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    expect(await f.tick(NOW)).toEqual({ release: NEW.release, notified: 2, errors: [] })
    await f.tick(later(1))
    expect(f.push).toHaveBeenCalledTimes(2)
    expect(f.push).toHaveBeenCalledWith('admin-1', {
      title: 'eigenEnterprise version 0.5.52 released',
      body: "It installs by itself in about an hour. You don't have to do anything.",
      url: UPDATES_HREF,
      tag: `release:${NEW.release}`,
    })
    expect(f.latest).not.toHaveBeenCalled()
    for (const canUpdate of [true, false]) expect(f.bell(NOW, canUpdate)!.detail).not.toMatch(/Install it|Settings/)
  })

  it('the bell shows it to a member too, opening What\'s new; owner and admins get Settings → Updates', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    await f.tick(NOW)
    expect(f.bell(NOW, false)).toEqual({
      key: `release:${NEW.release}`,
      kind: 'release',
      title: 'eigenEnterprise version 0.5.52 released',
      detail: "It installs by itself in about an hour. You don't have to do anything.",
      href: WHATS_NEW_HREF,
      at: NOW.toISOString(),
    })
    expect(f.bell(NOW, true)).toMatchObject({ href: UPDATES_HREF })
  })

  it('the time is true when it is read: it counts down, then says it is being installed, then goes after 2 hours', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    await f.tick(NOW)
    expect(f.bell(later(40), false)!.detail).toContain('in about 20 minutes')
    expect(f.bell(later(61), false)!.detail).toContain('It is being installed now.')
    expect(f.bell(later(60 + 121), false)).toBeNull()
  })

  it('a moved plan moves the notice, without a second push', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    await f.tick(NOW)
    f.s.plan = plan(180)
    expect(await f.tick(later(1))).toBeNull()
    expect(f.bell(NOW, false)!.detail).toContain('in about 3 hours')
    expect(f.push).toHaveBeenCalledTimes(2)
  })

  it('a withdrawn plan takes the notice away; the same release planned again brings it back quietly', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    await f.tick(NOW)
    f.s.plan = null
    await f.tick(later(1))
    expect(f.bell(later(1), true)).toBeNull()
    f.s.plan = plan(120)
    await f.tick(later(2))
    expect(f.bell(later(2), true)).not.toBeNull()
    expect(f.push).toHaveBeenCalledTimes(2)
  })

  it('a newer plan replaces the older one and is its own news', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    await f.tick(NOW)
    f.s.plan = plan(90, { release: 'eigenenterprise-0.5.53-ba9876543210', version: '0.5.53' })
    await f.tick(later(1))
    expect(f.rows.get(NEW.release)!.withdrawn).toBe(true)
    expect(f.bell(later(1), false)!.title).toContain('0.5.53')
    expect(f.push).toHaveBeenCalledTimes(4)
  })

  it('no news in a plan for what already runs, or one long past', async () => {
    for (const p of [plan(60, { version: '0.5.51' }), plan(-121)]) {
      const f = fake({ managed: true, plan: p })
      expect(await f.tick(NOW)).toBeNull()
      expect(f.rows.size).toBe(0)
    }
  })

  it('ee unreachable: the tick fails and nothing changes; the next one goes on', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    await f.tick(NOW)
    f.s.eeDown = true
    await expect(f.tick(later(1))).rejects.toThrow('ee is not reachable')
    expect(f.bell(later(1), false)).not.toBeNull()
    f.s.eeDown = false
    f.s.plan = null
    await f.tick(later(2))
    expect(f.bell(later(2), false)).toBeNull()
  })
})

describe('a server that changes hands', () => {
  it('self-hosted, now hosted: "install it" is gone, with a plan for the same release it installs by itself', async () => {
    const f = fake()
    await f.tick(NOW)
    f.s.managed = true
    await f.tick(later(1))
    expect(f.bell(later(1), true)).toBeNull()
    f.s.plan = plan(60)
    await f.tick(later(2))
    expect(f.bell(later(2), true)!.detail).toContain('by itself')
  })

  it('hosted, now self-hosted: the plan is gone and the owner reads how to install it', async () => {
    const f = fake({ managed: true, plan: plan(60) })
    await f.tick(NOW)
    Object.assign(f.s, { managed: false, plan: null })
    await f.tick(later(1))
    expect(f.bell(later(1), true)).toMatchObject({ detail: 'Install it in Settings → Updates' })
    expect(f.bell(later(1), false)).toBeNull()
  })
})

describe('releaseInboxItem', () => {
  const selfHosted: ReleaseNotice = { release: NEW.release, version: '0.5.52', noticedAt: '2026-12-01T09:00:00.000Z', installsAt: null }
  const hosted = { ...selfHosted, installsAt: later(60).toISOString() }
  const item = (n: ReleaseNotice | null, appVersion: string, canUpdate = true) => releaseInboxItem(n, { appVersion, canUpdate, now: NOW })

  it('a self-hosted notice is for the people who can install it', () => {
    expect(item(selfHosted, '0.5.51')).not.toBeNull()
    expect(item(selfHosted, '0.5.51', false)).toBeNull()
  })

  it('no item once this app runs that release or a newer one, or when nothing was announced', () => {
    for (const n of [selfHosted, hosted]) for (const v of ['0.5.52', '0.6.0', '0.10.0']) expect(item(n, v)).toBeNull()
    expect(item(null, '0.5.51')).toBeNull()
  })

  it('in German', () => {
    const de = (n: ReleaseNotice) => releaseInboxItem(n, { appVersion: '0.5.51', canUpdate: true, now: NOW, locale: 'de' })
    expect(de(hosted)).toMatchObject({ title: 'eigenEnterprise Version 0.5.52 ist erschienen', detail: 'Es installiert sich in etwa einer Stunde von selbst. Du musst nichts tun.' })
    expect(de(selfHosted)).toMatchObject({ detail: 'Installiere es unter Einstellungen → Updates' })
  })
})
