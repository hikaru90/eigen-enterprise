import { describe, expect, it } from 'vitest'
import type { MessageFrames, MessagesLive, StreamFrame, TypingBoardPort, TypingEntry } from './messages-types'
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
      return () => log.push(`${name} stop typing ${e.userId}`)
    },
    busy: () => false,
    subscribe: () => () => {},
  }
  return { hub: async () => hub, typing: () => board, sends }
}

/** A board that shows what is open on it (Messages' own lives in that module). */
class FakeBoard implements TypingBoardPort {
  readonly open = new Set<TypingEntry>()
  start(entry: TypingEntry): () => void {
    const shown = { ...entry }
    this.open.add(shown)
    return () => this.open.delete(shown)
  }
  busy(userId: string): boolean {
    return [...this.open].some((e) => e.userId === userId)
  }
  subscribe(): () => void {
    return () => {}
  }
}

describe('co-workers follow a Messages swap at once (messages.live, ctx.ports.onChange)', () => {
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
    expect(log).toEqual(['v1 sub cw1', 'v1 typing cw1', 'v1 unsub cw1', 'v2 sub cw1', 'v1 stop typing cw1', 'v2 typing cw1'])
    v2.sends.get('cw1')!({ id: 7, event: 'read', data: { conversationId: 'c', unread: 0 } })
    expect(heard).toEqual([7])
    frames.typing.start({ conversationId: 'c', threadRootId: null, userId: 'cw1' })
    expect(log.at(-1)).toBe('v2 typing cw1')

    off()
    expect(log.at(-1)).toBe('v2 unsub cw1')
    frames.stop()
    expect(watching).toBe(false)
  })

  it('moves a co-worker typing mid-turn to the new Messages board and clears it from the old one', async () => {
    const live = (board: FakeBoard): MessagesLive => ({ hub: async () => ({ subscribe: () => () => {} }), typing: () => board })
    const oldBoard = new FakeBoard()
    const newBoard = new FakeBoard()
    let current = live(oldBoard)
    let fire: () => void = () => {}
    const frames = await LiveMessagesFrames.start(
      async () => current,
      (cb) => {
        fire = cb
        return () => {}
      },
    )
    const stop = frames.typing.start({ conversationId: 'c', threadRootId: null, userId: 'cw1' })
    expect(oldBoard.busy('cw1')).toBe(true)

    current = live(newBoard)
    fire()
    await new Promise((r) => setTimeout(r, 0))
    expect(oldBoard.busy('cw1')).toBe(false)
    expect([...oldBoard.open]).toEqual([])
    expect([...newBoard.open]).toEqual([{ conversationId: 'c', threadRootId: null, userId: 'cw1' }])

    stop()
    expect(newBoard.busy('cw1')).toBe(false)
    expect([...newBoard.open]).toEqual([])
    stop()
    expect([...newBoard.open]).toEqual([])
    frames.stop()
  })

  it('a turn started while the swap is in flight still ends up on the new board only', async () => {
    const oldBoard = new FakeBoard()
    const newBoard = new FakeBoard()
    let releaseHub: () => void = () => {}
    const slowHub = new Promise<MessageFrames>((r) => (releaseHub = () => r({ subscribe: () => () => {} })))
    let current: MessagesLive = { hub: async () => ({ subscribe: () => () => {} }), typing: () => oldBoard }
    let fire: () => void = () => {}
    const frames = await LiveMessagesFrames.start(
      async () => current,
      (cb) => {
        fire = cb
        return () => {}
      },
    )
    current = { hub: () => slowHub, typing: () => newBoard }
    fire()
    const stop = frames.typing.start({ conversationId: 'c', threadRootId: 't', userId: 'cw2' })
    releaseHub()
    await new Promise((r) => setTimeout(r, 0))
    expect(oldBoard.busy('cw2')).toBe(false)
    expect(newBoard.busy('cw2')).toBe(true)
    stop()
    expect(newBoard.busy('cw2')).toBe(false)
    frames.stop()
  })
})
