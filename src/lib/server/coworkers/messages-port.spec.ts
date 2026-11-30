import { describe, expect, it } from 'vitest'
import type { MessageFrames, MessagesLive, StreamFrame, TypingBoardPort } from '$lib/ports/messages'
import { LiveMessagesFrames } from './messages-port'

function fakeLive(name: string, log: string[]): MessagesLive & { sends: Map<string, (f: StreamFrame) => void> } {
  const sends = new Map<string, (f: StreamFrame) => void>()
  const hub: MessageFrames = {
    subscribe(userId, send) {
      log.push(`${name} sub ${userId}`)
      sends.set(userId, send)
      return () => {
        log.push(`${name} unsub ${userId}`)
        sends.delete(userId)
      }
    },
  }
  const board: TypingBoardPort = {
    start: (e) => {
      log.push(`${name} typing ${e.userId}`)
      return () => {}
    },
    busy: () => false,
    subscribe: () => () => {},
  }
  return { hub: async () => hub, typing: () => board, sends }
}

describe('co-workers follow a Messages swap at once (messages.live, onPortChange)', () => {
  it('moves every subscription and the typing board to the new Messages when the port changes', async () => {
    const log: string[] = []
    const v1 = fakeLive('v1', log)
    const v2 = fakeLive('v2', log)
    let current: MessagesLive = v1
    let fire: () => void = () => {}
    let watching = true
    const frames = await LiveMessagesFrames.start(
      async () => current,
      (cb) => {
        fire = cb
        return () => {
          watching = false
        }
      },
    )
    const heard: number[] = []
    const off = frames.subscribe('cw1', (f) => heard.push(f.id))
    frames.typing.start({ conversationId: 'c', threadRootId: null, userId: 'cw1' })

    current = v2
    fire()
    await new Promise((r) => setTimeout(r, 0))
    expect(log).toEqual(['v1 sub cw1', 'v1 typing cw1', 'v1 unsub cw1', 'v2 sub cw1'])
    v2.sends.get('cw1')!({ id: 7, event: 'read', data: { conversationId: 'c', unread: 0 } })
    expect(heard).toEqual([7])
    frames.typing.start({ conversationId: 'c', threadRootId: null, userId: 'cw1' })
    expect(log.at(-1)).toBe('v2 typing cw1')

    off()
    expect(log.at(-1)).toBe('v2 unsub cw1')
    frames.stop()
    expect(watching).toBe(false)
  })
})
