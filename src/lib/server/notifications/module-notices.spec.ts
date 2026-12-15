import { describe, expect, it } from 'vitest'
import { loadInbox, markInboxRead, type InboxDeps } from './inbox'
import { memoryModuleNoticeStore, moduleNoticeItems, ModuleNoticeError, notifyFromModule, type ModuleNoticeDeps } from './module-notices'

/** Bell notices from official modules (wish 82d4a652): stored once per key, pushed once, in the bell as kind module. */

const NOW = new Date('2026-12-15T10:00:00Z')

function setup() {
  const store = memoryModuleNoticeStore()
  const pushes: Array<{ userId: string; tag: string; url: string }> = []
  let now = NOW
  const d: ModuleNoticeDeps = {
    store,
    push: async (userId, p) => {
      pushes.push({ userId, tag: p.tag, url: p.url })
    },
    now: () => now,
  }
  return { d, store, pushes, at: (t: Date) => (now = t) }
}

const added = { key: 'call:c1:added', title: 'Ana added you to a call', detail: 'Weekly sync\non Friday', href: '/m/calls?call=c1' }

describe('notifyFromModule', () => {
  it('stores a notice once per module, person and key; only a new one is pushed', async () => {
    const { d, store, pushes } = setup()
    expect(await notifyFromModule(d, 'calls', 'ben', added)).toEqual({ added: true })
    expect(await notifyFromModule(d, 'calls', 'ben', { ...added, title: 'changed' })).toEqual({ added: false })
    expect(await notifyFromModule(d, 'calls', 'sam', added)).toEqual({ added: true })
    expect(store.rows.map((r) => [r.userId, r.title, r.detail])).toEqual([
      ['ben', 'Ana added you to a call', 'Weekly sync on Friday'],
      ['sam', 'Ana added you to a call', 'Weekly sync on Friday'],
    ])
    expect(pushes).toEqual([
      { userId: 'ben', tag: 'module:calls:call:c1:added', url: '/m/calls?call=c1' },
      { userId: 'sam', tag: 'module:calls:call:c1:added', url: '/m/calls?call=c1' },
    ])
  })

  it('refuses a notice without key or title, and an href that is no path in the app', async () => {
    const { d, store, pushes } = setup()
    for (const bad of [
      { ...added, key: ' ' },
      { ...added, title: '' },
      { ...added, href: 'https://evil.example/x' },
      { ...added, href: '//evil.example/x' },
      { ...added, key: 'k'.repeat(201) },
    ])
      await expect(notifyFromModule(d, 'calls', 'ben', bad)).rejects.toBeInstanceOf(ModuleNoticeError)
    await expect(notifyFromModule(d, 'calls', '', added)).rejects.toBeInstanceOf(ModuleNoticeError)
    expect(store.rows).toEqual([])
    expect(pushes).toEqual([])
  })
})

describe('the bell (inbox source kind module)', () => {
  it('lists the person’s notices of the last 14 days, and mark_read covers them', async () => {
    const { d, at } = setup()
    at(new Date('2026-11-20T10:00:00Z'))
    await notifyFromModule(d, 'calls', 'ben', { ...added, key: 'old' })
    at(NOW)
    await notifyFromModule(d, 'calls', 'ben', added)
    await notifyFromModule(d, 'calls', 'sam', { ...added, key: 'other' })
    expect(await moduleNoticeItems(d, 'ben')).toEqual([
      { key: 'module:calls:call:c1:added', kind: 'module', title: 'Ana added you to a call', detail: 'Weekly sync on Friday', href: '/m/calls?call=c1', at: NOW.toISOString() },
    ])

    const read = new Set<string>()
    const inbox: InboxDeps = {
      sources: (userId) => moduleNoticeItems(d, userId),
      reads: {
        readKeys: async (_u, keys) => new Set(keys.filter((k) => read.has(k))),
        markRead: async (_u, keys) => keys.forEach((k) => read.add(k)),
      },
    }
    expect((await loadInbox(inbox, 'ben')).unread).toBe(1)
    const after = await markInboxRead(inbox, 'ben', ['module:calls:call:c1:added'])
    expect(after.gone).toEqual([])
    expect(after.items).toMatchObject([{ kind: 'module', unread: false }])
    expect(after.unread).toBe(0)
  })
})
