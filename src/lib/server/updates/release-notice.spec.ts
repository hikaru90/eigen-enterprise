import { describe, expect, it, vi } from 'vitest'
import { noticeNewRelease, releaseInboxItem, UPDATES_HREF, type ReleaseNoticeDeps } from './release-notice'

const NEW = { release: 'eigenenterprise-0.5.52-0123456789ab', version: '0.5.52', state: 'available' }

function fake(o: { latest?: ReleaseNoticeDeps['latest'] extends () => Promise<infer L> ? L : never; push?: ReleaseNoticeDeps['push'] } = {}) {
  const claimed = new Set<string>()
  const push = vi.fn(o.push ?? (async () => ({ sent: 1 })))
  const deps: ReleaseNoticeDeps = {
    latest: async () => (o.latest === undefined ? NEW : o.latest),
    claim: async (release) => {
      if (claimed.has(release)) return false
      claimed.add(release)
      return true
    },
    recipients: async () => ['owner-1', 'admin-1'],
    push,
  }
  return { deps, push, claimed }
}

describe('noticeNewRelease (wish 9641ea7f): one push per new release to owner and admins', () => {
  it('pushes the owner and every admin once, with a link to Settings → Updates', async () => {
    const f = fake()
    const r = await noticeNewRelease(f.deps)
    expect(r).toEqual({ release: NEW.release, notified: 2, errors: [] })
    expect(f.push).toHaveBeenCalledTimes(2)
    expect(f.push).toHaveBeenCalledWith('owner-1', {
      title: 'eigenEnterprise 0.5.52 is available',
      body: 'Settings → Updates installs it (a safety copy first, rollback stays possible).',
      url: UPDATES_HREF,
      tag: `release:${NEW.release}`,
    })
  })

  it('never repeats a release it already announced', async () => {
    const f = fake()
    await noticeNewRelease(f.deps)
    expect(await noticeNewRelease(f.deps)).toBeNull()
    expect(f.push).toHaveBeenCalledTimes(2)
  })

  it('says nothing when the server runs the newest release, or no release could be looked up (managed box, update running)', async () => {
    expect(await noticeNewRelease(fake({ latest: { ...NEW, state: 'installed' } }).deps)).toBeNull()
    expect(await noticeNewRelease(fake({ latest: { ...NEW, state: 'older' } }).deps)).toBeNull()
    expect(await noticeNewRelease(fake({ latest: null }).deps)).toBeNull()
  })

  it('a push that fails for one person is reported, the others still get theirs, and the release is not retried', async () => {
    const f = fake({ push: async (id) => { if (id === 'owner-1') throw new Error('push service 500') ; return { sent: 1 } } })
    expect(await noticeNewRelease(f.deps)).toEqual({ release: NEW.release, notified: 1, errors: ['owner-1: push service 500'] })
    expect(await noticeNewRelease(f.deps)).toBeNull()
  })
})

describe('releaseInboxItem: the bell keeps the newest announced release until it runs', () => {
  const notice = { release: NEW.release, version: '0.5.52', noticedAt: '2026-12-01T09:00:00.000Z' }

  it('an announced release newer than this app is an item linking to Settings → Updates', () => {
    expect(releaseInboxItem(notice, '0.5.51')).toEqual({
      key: `release:${NEW.release}`,
      kind: 'release',
      title: 'eigenEnterprise 0.5.52 is available',
      detail: 'Install it in Settings → Updates',
      href: UPDATES_HREF,
      at: notice.noticedAt,
    })
  })

  it('no item once this app runs that release or a newer one, or when nothing was announced', () => {
    expect(releaseInboxItem(notice, '0.5.52')).toBeNull()
    expect(releaseInboxItem(notice, '0.6.0')).toBeNull()
    expect(releaseInboxItem(notice, '0.10.0')).toBeNull()
    expect(releaseInboxItem(null, '0.5.51')).toBeNull()
  })
})
