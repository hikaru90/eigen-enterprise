import { describe, expect, it, vi } from 'vitest'
import { CHANGELOG } from '$lib/changelog'
import { noticeUpgrade, upgradeInboxItem, WHATS_NEW_HREF, type UpgradeNoticeDeps } from './upgrade-notice'

const KNOWN = CHANGELOG[0]!

function fake(o: { appVersion?: string; lastSeen?: string | null; hasPeople?: boolean; push?: UpgradeNoticeDeps['push'] } = {}) {
  const claimed = new Map<string, { previous: string | null; announced: boolean }>()
  const push = vi.fn(o.push ?? (async () => ({ sent: 1 })))
  const deps: UpgradeNoticeDeps = {
    appVersion: o.appVersion ?? KNOWN.version,
    lastSeen: async () => (o.lastSeen === undefined ? '0.0.1' : o.lastSeen),
    hasPeople: async () => o.hasPeople ?? true,
    claim: async (version, previous, announced) => {
      if (claimed.has(version)) return false
      claimed.set(version, { previous, announced })
      return true
    },
    recipients: async () => ['owner-1', 'admin-1'],
    push,
  }
  return { deps, push, claimed }
}

describe('noticeUpgrade (owner 2026-12-17): the company learns its box was upgraded', () => {
  it('pushes the owner and every admin once, with what changed and a link to What\'s new', async () => {
    const f = fake()
    const r = await noticeUpgrade(f.deps)
    expect(r).toMatchObject({ version: KNOWN.version, previous: '0.0.1', notified: 2, errors: [] })
    expect(f.push).toHaveBeenCalledTimes(2)
    const payload = f.push.mock.calls[0]![1]
    expect(payload).toMatchObject({ title: `eigenEnterprise was updated to ${KNOWN.version}`, url: WHATS_NEW_HREF, tag: `update:${KNOWN.version}` })
    expect(payload.body).toContain(KNOWN.changes[0])
  })

  it('never announces the same version twice (restart, second slot)', async () => {
    const f = fake()
    await noticeUpgrade(f.deps)
    expect(await noticeUpgrade(f.deps)).toBeNull()
    expect(f.push).toHaveBeenCalledTimes(2)
  })

  it('tells nobody on a rollback or the same version', async () => {
    expect(await noticeUpgrade(fake({ lastSeen: '999.0.0' }).deps)).toBeNull()
    const same = fake({ lastSeen: KNOWN.version })
    expect(await noticeUpgrade(same.deps)).toBeNull()
    expect(same.push).not.toHaveBeenCalled()
  })

  it('records a fresh install silently', async () => {
    const f = fake({ lastSeen: null, hasPeople: false })
    expect(await noticeUpgrade(f.deps)).toBeNull()
    expect(f.push).not.toHaveBeenCalled()
    expect(f.claimed.get(KNOWN.version)).toEqual({ previous: null, announced: false })
  })

  it('announces the first boot after this feature on an install with people', async () => {
    const f = fake({ lastSeen: null, hasPeople: true })
    expect(await noticeUpgrade(f.deps)).toMatchObject({ previous: null, notified: 2 })
  })

  it('keeps going when one push fails and reports it', async () => {
    const f = fake({ push: async (id) => { if (id === 'owner-1') throw new Error('gone') } })
    expect(await noticeUpgrade(f.deps)).toMatchObject({ notified: 1, errors: ['owner-1: gone'] })
  })
})

describe('upgradeInboxItem: everyone sees the upgrade in the bell for 14 days', () => {
  const notice = { version: KNOWN.version, previousVersion: null, noticedAt: '2026-12-17T10:00:00.000Z' }

  it('lists the changes, one per line, linking What\'s new', () => {
    expect(upgradeInboxItem(notice, new Date('2026-12-18T10:00:00Z'))).toEqual({
      key: `update:${KNOWN.version}`,
      kind: 'update',
      title: `eigenEnterprise was updated to ${KNOWN.version}`,
      detail: KNOWN.changes.join('\n'),
      href: WHATS_NEW_HREF,
      at: notice.noticedAt,
    })
  })

  it('is gone after 14 days, and when there is no upgrade', () => {
    expect(upgradeInboxItem(notice, new Date('2027-01-01T10:00:01Z'))).toBeNull()
    expect(upgradeInboxItem(null, new Date())).toBeNull()
  })
})
