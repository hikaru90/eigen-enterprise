import { describe, expect, it } from 'vitest'
import {
  clearNotifications,
  fetchStrategy,
  notificationFor,
  notificationTarget,
  OFFLINE_HTML,
  parsePushPayload,
  renewedSubscriptionBody,
  UNREADABLE_PUSH,
  type ClearRegistration,
} from './sw-core'

const data = (raw: string) => ({ text: () => raw })

describe('parsePushPayload', () => {
  it('reads the server payload (title, body, url, tag, badge)', () => {
    const raw = JSON.stringify({ title: 'Bea', body: 'hi', url: '/messages?c=1', tag: 'messages-1', badge: 3 })
    expect(parsePushPayload(data(raw))).toEqual({
      title: 'Bea',
      body: 'hi',
      url: '/messages?c=1',
      tag: 'messages-1',
      badge: 3,
    })
  })

  it('a payload without a badge carries none', () => {
    const raw = JSON.stringify({ title: 'T', body: 'B', url: '/', tag: 't' })
    expect(parsePushPayload(data(raw)).badge).toBeUndefined()
  })

  it('an unreadable push says so — never a made-up message', () => {
    // Every push must show a notification (iOS revokes silent ones), so a broken
    // payload is shown as broken, not dropped and not dressed up.
    expect(parsePushPayload(null)).toEqual(UNREADABLE_PUSH)
    expect(parsePushPayload(data('not json'))).toEqual(UNREADABLE_PUSH)
    expect(parsePushPayload(data(JSON.stringify({ title: 'only a title' })))).toEqual(UNREADABLE_PUSH)
    expect(parsePushPayload(data(JSON.stringify({ title: 'T', body: 'B', url: '/', tag: 't', badge: -1 })))).toEqual(
      UNREADABLE_PUSH,
    )
  })
})

describe('notificationFor', () => {
  it('replaces the previous notification of the same conversation (tag) and keeps the url', () => {
    const n = notificationFor({ title: 'Bea', body: 'hi', url: '/messages?c=1', tag: 'messages-1' })
    expect(n.title).toBe('Bea')
    expect(n.options).toMatchObject({
      body: 'hi',
      tag: 'messages-1',
      renotify: true,
      data: { url: '/messages?c=1' },
      icon: '/app-icon/any-192.png',
      badge: '/notification-badge.png',
    })
  })
})

describe('notificationTarget', () => {
  it('resolves app paths on the origin', () => {
    expect(notificationTarget({ url: '/messages?c=1&t=2' }, 'https://os.co.test')).toEqual({
      href: 'https://os.co.test/messages?c=1&t=2',
      path: '/messages?c=1&t=2',
    })
  })

  it('never leaves the origin, and opens the app when the data has no url', () => {
    expect(notificationTarget({ url: 'https://evil.test/x' }, 'https://os.co.test').href).toBe('https://os.co.test/')
    expect(notificationTarget(null, 'https://os.co.test').path).toBe('/')
  })
})

describe('fetchStrategy', () => {
  const origin = 'https://os.co.test'
  const shell = new Set(['/_app/immutable/entry/start.abc.js', '/pwa-192.png'])
  const req = (url: string, mode: RequestMode = 'cors', method = 'GET') => ({ url, mode, method })

  it('serves the hashed app shell from cache', () => {
    expect(fetchStrategy(req(`${origin}/_app/immutable/entry/start.abc.js`), origin, shell)).toBe('cache')
  })

  it('page loads go to the network, with an explicit offline page when it is unreachable', () => {
    expect(fetchStrategy(req(`${origin}/messages`, 'navigate'), origin, shell)).toBe('network-or-offline')
  })

  it('leaves everything else alone: APIs, the live stream, other origins, writes', () => {
    expect(fetchStrategy(req(`${origin}/api/messages/stream?after=1`), origin, shell)).toBe('passthrough')
    expect(fetchStrategy(req(`${origin}/api/messages/conversations`), origin, shell)).toBe('passthrough')
    expect(fetchStrategy(req('https://fonts.googleapis.com/css'), origin, shell)).toBe('passthrough')
    expect(fetchStrategy(req(`${origin}/pwa-192.png`, 'cors', 'POST'), origin, shell)).toBe('passthrough')
  })
})

describe('OFFLINE_HTML', () => {
  it('tells the person they are offline and lets them retry', () => {
    expect(OFFLINE_HTML).toContain('offline')
    expect(OFFLINE_HTML).toContain('location.reload()')
  })
})

describe('renewedSubscriptionBody (pushsubscriptionchange)', () => {
  const next = { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } }

  it('posts the new subscription and the endpoint it replaces', () => {
    expect(renewedSubscriptionBody(next, 'https://push.example/old')).toEqual({
      ...next,
      replacesEndpoint: 'https://push.example/old',
    })
  })

  it('posts only the new one when the browser no longer knows the old', () => {
    expect(renewedSubscriptionBody(next, null)).toEqual(next)
  })

  it('fails loud on a subscription without keys', () => {
    expect(() => renewedSubscriptionBody({ endpoint: 'https://push.example/new' }, null)).toThrow(/keys/)
  })
})

describe('clear pushes (wishes 0c009f9c, 562a9a75): read or done on one device, gone on all', () => {
  it('reads a clear push: the tag whose notifications go, and the badge', () => {
    expect(parsePushPayload(data(JSON.stringify({ clear: 'messages-1', badge: 2 })))).toEqual({ clear: 'messages-1', badge: 2 })
    expect(parsePushPayload(data(JSON.stringify({ clear: 'reminder-r1' })))).toEqual({ clear: 'reminder-r1' })
    expect(parsePushPayload(data(JSON.stringify({ clear: '' })))).toEqual(UNREADABLE_PUSH)
    expect(parsePushPayload(data(JSON.stringify({ clear: 'messages-1', badge: 1.5 })))).toEqual(UNREADABLE_PUSH)
  })

  function fakeRegistration(open: Array<{ title: string; body: string; tag: string }>) {
    const shown: Array<{ title: string; options: NotificationOptions }> = []
    const list = open.map((n) => ({ ...n, data: { url: '/messages' }, closed: false, close() { this.closed = true } }))
    const reg: ClearRegistration = {
      async getNotifications(filter) {
        return list.filter((n) => !n.closed && (!filter?.tag || n.tag === filter.tag))
      },
      async showNotification(title, options) {
        shown.push({ title, options: options ?? {} })
        // Same tag: the browser replaces the open one.
        const same = list.find((n) => !n.closed && n.tag === options?.tag)
        if (same) Object.assign(same, { title, body: options?.body ?? '' })
        else list.push({ title, body: options?.body ?? '', tag: options?.tag ?? '', data: { url: '/' }, closed: false, close() { this.closed = true } })
      },
    }
    return { reg, list, shown }
  }

  it('closes every notification with that tag and leaves the others', async () => {
    const { reg, list } = fakeRegistration([
      { title: 'Bea', body: 'hi', tag: 'messages-1' },
      { title: 'Carl', body: 'yo', tag: 'messages-2' },
    ])
    await clearNotifications(reg, 'messages-1')
    expect(list.filter((n) => n.tag === 'messages-1').every((n) => n.closed)).toBe(true)
    expect(list.find((n) => n.tag === 'messages-2')?.closed).toBe(false)
  })

  it('still shows a notification (silently, replacing the open one) so iOS keeps the subscription', async () => {
    // WebKit counts a push that shows no notification against the subscription and revokes it after a few.
    const { reg, shown } = fakeRegistration([{ title: 'Bea', body: 'hi', tag: 'messages-1' }])
    await clearNotifications(reg, 'messages-1')
    expect(shown).toHaveLength(1)
    expect(shown[0].title).toBe('Bea')
    expect(shown[0].options).toMatchObject({ tag: 'messages-1', body: 'hi', silent: true, renotify: false })
  })

  it('with nothing open for the tag (already swiped away) it shows and closes one silently', async () => {
    const { reg, list, shown } = fakeRegistration([])
    await clearNotifications(reg, 'reminder-r1')
    expect(shown).toHaveLength(1)
    expect(shown[0].options).toMatchObject({ tag: 'reminder-r1', silent: true })
    expect(list.every((n) => n.closed)).toBe(true)
  })
})

describe('a ringing call (wish bfee466e): Join right on the notification', () => {
  const ring = {
    title: 'Ann Example · eigenEnterprise call',
    body: 'Calling you now',
    url: '/calls/c1',
    tag: 'call-c1',
    actions: [{ action: 'join', title: 'Join', url: '/calls/c1' }],
    requireInteraction: true,
  }
  const asData = (p: unknown) => ({ text: () => JSON.stringify(p) })

  it('keeps the actions and stays up until handled', () => {
    expect(parsePushPayload(asData(ring))).toEqual(ring)
    const n = notificationFor(ring)
    expect(n.options.actions).toEqual([{ action: 'join', title: 'Join' }])
    expect(n.options.requireInteraction).toBe(true)
    expect(n.options.data).toEqual({ url: '/calls/c1', actions: { join: '/calls/c1' } })
  })

  it('an action opens its own url; an unknown action or a plain tap opens the notification url', () => {
    const data = notificationFor({ ...ring, actions: [{ action: 'join', title: 'Join', url: '/calls/c1?join=1' }] }).options.data
    expect(notificationTarget(data, 'https://os.co.test', 'join').path).toBe('/calls/c1?join=1')
    expect(notificationTarget(data, 'https://os.co.test', 'other').path).toBe('/calls/c1')
    expect(notificationTarget(data, 'https://os.co.test').path).toBe('/calls/c1')
  })

  it('a malformed action is an unreadable push, never half-shown', () => {
    expect(parsePushPayload(asData({ ...ring, actions: [{ action: 'join' }] }))).toEqual(UNREADABLE_PUSH)
    expect(parsePushPayload(asData({ ...ring, requireInteraction: 'yes' }))).toEqual(UNREADABLE_PUSH)
  })

  it('plain pushes stay as they were (no actions, no requireInteraction)', () => {
    const n = notificationFor({ title: 'Bea', body: 'hi', url: '/m', tag: 't' })
    expect(n.options.actions).toBeUndefined()
    expect(n.options.requireInteraction).toBeUndefined()
    expect(n.options.data).toEqual({ url: '/m' })
  })
})
