import type { StreamSource } from './resumable-stream'
import { describe, expect, it } from 'vitest'
import { applyUnreadFrame, MessagesUnread, unreadTotal } from './unread-count.svelte'

describe('the sidebar Messages counter (wish f397009a)', () => {
  it('sums each conversation and follows message, conversation and read frames', () => {
    let m: Record<string, number> = { a: 2, b: 0 }
    expect(unreadTotal(m)).toBe(2)
    m = applyUnreadFrame(m, 'message', { message: { conversationId: 'b' }, unread: 3 })
    expect(unreadTotal(m)).toBe(5)
    m = applyUnreadFrame(m, 'read', { conversationId: 'a', unread: 0 })
    expect(unreadTotal(m)).toBe(3)
    m = applyUnreadFrame(m, 'conversation', { conversation: { id: 'c', unread: 1 } })
    expect(unreadTotal(m)).toBe(4)
    expect(applyUnreadFrame(m, 'presence', { people: [] })).toBe(m)
  })
})

describe('the app-icon badge follows the counter on every open device (wish 0c009f9c)', () => {
  function fakeStream() {
    const listeners = new Map<string, (e: MessageEvent) => void>()
    const source: StreamSource = {
      readyState: 1,
      addEventListener: (type, fn) => void listeners.set(type, fn),
      close: () => {},
    }
    const emit = (type: string, data: unknown) =>
      listeners.get(type)?.({ data: JSON.stringify(data), lastEventId: '9' } as MessageEvent)
    return { source, emit }
  }

  it('sets the badge from the seed and again whenever a frame changes the total', () => {
    const badges: number[] = []
    const unread = new MessagesUnread({ cursor: 1, byConversation: { a: 2 } }, (n) => badges.push(n))
    const { source, emit } = fakeStream()
    unread.connect(() => source)
    expect(badges).toEqual([2])
    // Read on another device: the read frame arrives here, the badge clears here too.
    emit('read', { conversationId: 'a', unread: 0 })
    expect(badges).toEqual([2, 0])
    emit('presence', { people: [] })
    expect(badges).toEqual([2, 0])
  })
})
