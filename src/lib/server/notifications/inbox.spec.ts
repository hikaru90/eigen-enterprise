import { describe, expect, it } from 'vitest'
import { InboxError, loadInbox, markInboxRead, type InboxDeps, type InboxSourceItem } from './inbox'

function setup(items: InboxSourceItem[]) {
  const reads = new Map<string, Set<string>>()
  const deps: InboxDeps = {
    sources: async () => items,
    reads: {
      async readKeys(userId, keys) {
        const mine = reads.get(userId) ?? new Set()
        return new Set(keys.filter((k) => mine.has(k)))
      },
      async markRead(userId, keys) {
        const mine = reads.get(userId) ?? new Set<string>()
        keys.forEach((k) => mine.add(k))
        reads.set(userId, mine)
      },
    },
  }
  return deps
}

const item = (key: string, at: string): InboxSourceItem => ({ key, kind: 'question', title: key, detail: '', href: '/x', at })

describe('notification inbox', () => {
  it('lists every item newest first, all unread at first', async () => {
    const inbox = await loadInbox(setup([item('a', '2026-11-01T00:00:00Z'), item('b', '2026-11-02T00:00:00Z')]), 'u')
    expect(inbox.items.map((i) => i.key)).toEqual(['b', 'a'])
    expect(inbox.unread).toBe(2)
  })

  it('marking read keeps the item but drops it from the unread count, per person', async () => {
    const d = setup([item('question:a', '2026-11-01T00:00:00Z'), item('question:b', '2026-11-02T00:00:00Z')])
    const after = await markInboxRead(d, 'u', ['question:a'])
    expect(after.unread).toBe(1)
    expect(after.items.find((i) => i.key === 'question:a')?.unread).toBe(false)
    expect((await loadInbox(d, 'other')).unread).toBe(2)
  })

  it('mentions come in their own list (the items keep their kinds), count as unread and mark read like the rest', async () => {
    const mention: InboxSourceItem = { key: 'mention:m1', kind: 'mention', title: 'Kim mentioned you in #general', detail: 'hey', href: '/messages?c=c1', at: '2026-11-03T00:00:00Z' }
    const d = setup([item('a', '2026-11-01T00:00:00Z'), mention])
    const inbox = await loadInbox(d, 'u')
    expect(inbox.items.map((i) => i.key)).toEqual(['a'])
    expect(inbox.mentions.map((i) => [i.key, i.unread])).toEqual([['mention:m1', true]])
    expect(inbox.unread).toBe(2)
    const after = await markInboxRead(d, 'u', ['mention:m1'])
    expect(after.mentions[0].unread).toBe(false)
    expect(after.unread).toBe(1)
  })

  it('reminders and the release notice come in their own lists, count as unread and mark read like the rest', async () => {
    const reminder: InboxSourceItem = { key: 'reminder:r1:2026-11-04T00:00:00Z', kind: 'reminder', title: 'Reminder: pay rent', detail: 'pay rent', href: '/m/memory/reminders', at: '2026-11-04T00:00:00Z' }
    const release: InboxSourceItem = { key: 'release:1.2.0', kind: 'release', title: 'eigenEnterprise 1.2.0 is ready', detail: '', href: '/settings/updates', at: '2026-11-05T00:00:00Z' }
    const d = setup([item('a', '2026-11-01T00:00:00Z'), reminder, release])
    const inbox = await loadInbox(d, 'u')
    expect(inbox.items.map((i) => i.key)).toEqual(['a'])
    expect(inbox.reminders.map((i) => [i.key, i.unread])).toEqual([[reminder.key, true]])
    expect(inbox.releases.map((i) => [i.key, i.unread])).toEqual([['release:1.2.0', true]])
    expect(inbox.unread).toBe(3)
    const after = await markInboxRead(d, 'u', [reminder.key, 'release:1.2.0'])
    expect(after.reminders[0].unread).toBe(false)
    expect(after.releases[0].unread).toBe(false)
    expect(after.unread).toBe(1)
  })

  it('a critical security finding comes in its own list (securityAlerts), unread until marked', async () => {
    const item = { key: 'security:console_https:t', kind: 'security' as const, title: 'T', detail: 'D', href: '/settings/security', at: '2026-12-07T06:00:00.000Z' }
    const read = new Set<string>()
    const deps = { sources: async () => [item], reads: { readKeys: async () => read, markRead: async (_: string, keys: string[]) => keys.forEach((k) => read.add(k)) } }
    expect(await loadInbox(deps, 'ana')).toMatchObject({ items: [], serverAlerts: [], securityAlerts: [{ key: item.key, unread: true }], unread: 1 })
    expect((await markInboxRead(deps, 'ana', [item.key])).securityAlerts[0]!.unread).toBe(false)
  })

  it("Cloud's operator notices come in their own list (cloudNotices) with urgent, and are marked read the inbox's way", async () => {
    const problem = { key: 'cloud:0b9a7c3e-1f2d-4c5b-8a6e-9d8c7b6a5f4e', kind: 'cloud' as const, title: 'Backup failed', detail: 'acme', href: '/notices/cloud/0b9a7c3e-1f2d-4c5b-8a6e-9d8c7b6a5f4e', at: '2026-12-28T06:00:00.000Z', urgent: true }
    const good = { ...problem, key: 'cloud:1b9a7c3e-1f2d-4c5b-8a6e-9d8c7b6a5f4e', title: 'New company', urgent: false, at: '2026-12-28T05:00:00.000Z' }
    const read = new Set<string>()
    const deps = { sources: async () => [problem, good], reads: { readKeys: async () => read, markRead: async (_: string, keys: string[]) => keys.forEach((k) => read.add(k)) } }
    const inbox = await loadInbox(deps, 'ana')
    expect(inbox.items).toEqual([])
    expect(inbox.cloudNotices.map((i) => [i.key, i.urgent, i.unread])).toEqual([
      [problem.key, true, true],
      [good.key, false, true],
    ])
    expect(inbox.unread).toBe(2)
    const after = await markInboxRead(deps, 'ana', [problem.key])
    expect(after.cloudNotices[0]!.unread).toBe(false)
    expect(after.gone).toEqual([])
  })

  it('a slot ee restarted comes in its own list (serverAlerts), unread until marked', async () => {
    const alert: InboxSourceItem = { key: 'server:k1', kind: 'server', title: 'eigenEnterprise was restarted', detail: 'x', href: '/m/website/settings', at: '2026-11-06T00:00:00Z' }
    const d = setup([item('a', '2026-11-01T00:00:00Z'), alert])
    const inbox = await loadInbox(d, 'u')
    expect(inbox.items.map((i) => i.key)).toEqual(['a'])
    expect(inbox.serverAlerts.map((i) => [i.key, i.unread])).toEqual([['server:k1', true]])
    const after = await markInboxRead(d, 'u', ['server:k1'])
    expect(after.serverAlerts[0].unread).toBe(false)
  })

  it('an item that left meanwhile (answered in another tab) is no error: the rest is marked, the key is named gone and never stored', async () => {
    const items = [item('question:a', '2026-11-01T00:00:00Z'), item('question:b', '2026-11-02T00:00:00Z')]
    const d = setup(items)
    items.splice(1, 1)
    const after = await markInboxRead(d, 'u', ['question:a', 'question:b'])
    expect(after).toMatchObject({ unread: 0, gone: ['question:b'] })
    expect(await d.reads.readKeys('u', ['question:a', 'question:b'])).toEqual(new Set(['question:a']))
    items.length = 0
    expect(await markInboxRead(d, 'u', ['question:a'])).toMatchObject({ items: [], gone: ['question:a'] })
  })

  it('a calendar invitation received by mail is marked read like every other item', async () => {
    const invite: InboxSourceItem = { key: 'calendar_invite:i1:2026-12-07T08:00:00.000Z', kind: 'calendar_invite', title: 'Invitation: Planning', detail: 'x', href: '/', at: '2026-12-07T08:00:00.000Z' }
    expect(await markInboxRead(setup([invite]), 'u', [invite.key])).toMatchObject({ unread: 0, gone: [] })
  })

  it('refuses what is no inbox key at all, and an empty list', async () => {
    const d = setup([item('question:a', '2026-11-01T00:00:00Z')])
    for (const bad of ['nope', 'question:', 'thing:1']) await expect(markInboxRead(d, 'u', ['question:a', bad])).rejects.toThrow(InboxError)
    expect((await loadInbox(d, 'u')).unread).toBe(1)
    await expect(markInboxRead(d, 'u', [])).rejects.toThrow(InboxError)
  })
})
