import type { CoworkerMessages } from './turns'
import { coworkersContext } from '../context'
import { coworkersHost } from './host'
import type { MessageFrames, MessagesChat, MessagesLive, StreamFrame, TypingBoardPort, TypingEntry } from './messages-types'

/**
 * Messages is an official module (plan/phase-module-releases.md §11): the co-workers reach it
 * through its ports, looked up at call time, so a Messages version swap is picked up and a
 * switched-off Messages fails loud (port_unavailable).
 */

/** `messages.chat`, now. */
export const messagesChatNow = (): Promise<MessagesChat> => coworkersContext().ports.get<MessagesChat>('messages.chat')

/** The turns' view of Messages: every read looks the port up when it runs. */
export const liveCoworkerMessages: CoworkerMessages = {
  getConversation: async (id) => (await messagesChatNow()).getConversation(id),
  getMessage: async (id) => (await messagesChatNow()).getMessage(id),
  memberIds: async (conversationId) => (await messagesChatNow()).memberIds(conversationId),
  listPeople: async () => (await messagesChatNow()).listPeople(),
  canUse: async (userId, c, level) => (await messagesChatNow()).canUse(userId, c, level),
  listMessages: async (readerId, conversationId, opts) => (await messagesChatNow()).listMessages(readerId, conversationId, opts),
  listThread: async (readerId, parentId) => (await messagesChatNow()).listThread(readerId, parentId),
}

/**
 * The hub frames and typing board of whichever Messages is loaded now. A subscription is held
 * against the hub it was made on; when `messages.live` changes (a Messages load, swap, rollback or
 * failure-restore: onPortChange) `resync()` moves every subscription to the current hub at once,
 * and the typing board follows: every open "is typing…" entry is cleared from the old board and
 * shown on the new one, and its stop clears it wherever it is shown then. While Messages is
 * withdrawn mid-swap the old ones stay (logged).
 */
export class LiveMessagesFrames implements MessageFrames {
  private hub: MessageFrames
  private board: TypingBoardPort
  private readonly subs = new Map<number, { userId: string; send: (f: StreamFrame) => void; off: () => void }>()
  /** Open typing entries, each with the stop of the board it is shown on now. */
  private readonly typists = new Map<number, { entry: TypingEntry; stop: () => void }>()
  private next = 0

  private constructor(
    private live: MessagesLive,
    hub: MessageFrames,
    private readonly lookup: () => Promise<MessagesLive>,
  ) {
    this.hub = hub
    this.board = live.typing()
  }

  private unwatch: () => void = () => {}

  static async start(
    lookup: () => Promise<MessagesLive> = () => coworkersContext().ports.get<MessagesLive>('messages.live'),
    watch: (cb: () => void) => () => void = (cb) => coworkersHost().onPortChange('messages.live', cb),
  ): Promise<LiveMessagesFrames> {
    const live = await lookup()
    const frames = new LiveMessagesFrames(live, await live.hub(), lookup)
    frames.unwatch = watch(() => {
      frames.resync().catch((err: unknown) => console.error('[coworkers] following a Messages change failed', err))
    })
    return frames
  }

  /** Stops following Messages (the subscriptions are the listener's to drop). */
  stop(): void {
    this.unwatch()
  }

  subscribe(userId: string, send: (frame: StreamFrame) => void): () => void {
    const id = this.next++
    this.subs.set(id, { userId, send, off: this.hub.subscribe(userId, send) })
    return () => {
      this.subs.get(id)?.off()
      this.subs.delete(id)
    }
  }

  /** "<name> is typing…" on the current board, following it across a Messages swap until stopped. */
  readonly typing = {
    start: (entry: TypingEntry): (() => void) => {
      const id = this.next++
      this.typists.set(id, { entry, stop: this.board.start(entry) })
      return () => {
        this.typists.get(id)?.stop()
        this.typists.delete(id)
      }
    },
  }

  /** Follows a Messages swap: the current port's hub and board (a no-op while it is the same one). */
  async resync(): Promise<void> {
    const live = await this.lookup()
    if (live === this.live) return
    const hub = await live.hub()
    this.live = live
    this.hub = hub
    const board = live.typing()
    this.board = board
    for (const s of this.subs.values()) {
      s.off()
      s.off = hub.subscribe(s.userId, s.send)
    }
    for (const t of this.typists.values()) {
      t.stop()
      t.stop = board.start(t.entry)
    }
  }
}
