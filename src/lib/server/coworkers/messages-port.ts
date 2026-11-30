import type { MessageFrames, MessagesChat, MessagesLive, StreamFrame, TypingBoardPort, TypingEntry } from '$lib/ports/messages'
import { getPort } from '$lib/module-host/ports'
import type { CoworkerMessages } from './turns'

/**
 * Messages is an official module (plan/phase-module-releases.md §11): the co-workers reach it
 * through its ports, looked up at call time, so a Messages version swap is picked up and a
 * switched-off Messages fails loud (port_unavailable).
 */

/** `messages.chat`, now. */
export const messagesChatNow = (): Promise<MessagesChat> => getPort<MessagesChat>('messages.chat')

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
 * against the hub it was made on; `resync()` (called by the turns' sweep and after co-worker
 * changes) moves every subscription to the current hub when Messages was swapped, and the typing
 * board follows the same swap.
 */
export class LiveMessagesFrames implements MessageFrames {
  private hub: MessageFrames
  private board: TypingBoardPort
  private readonly subs = new Map<number, { userId: string; send: (f: StreamFrame) => void; off: () => void }>()
  private next = 0

  private constructor(
    private live: MessagesLive,
    hub: MessageFrames,
    private readonly lookup: () => Promise<MessagesLive>,
  ) {
    this.hub = hub
    this.board = live.typing()
  }

  static async start(lookup: () => Promise<MessagesLive> = () => getPort<MessagesLive>('messages.live')): Promise<LiveMessagesFrames> {
    const live = await lookup()
    return new LiveMessagesFrames(live, await live.hub(), lookup)
  }

  subscribe(userId: string, send: (frame: StreamFrame) => void): () => void {
    const id = this.next++
    this.subs.set(id, { userId, send, off: this.hub.subscribe(userId, send) })
    return () => {
      this.subs.get(id)?.off()
      this.subs.delete(id)
    }
  }

  /** "<name> is typing…" on the current board. */
  readonly typing = { start: (entry: TypingEntry): (() => void) => this.board.start(entry) }

  /** Follows a Messages swap: the current port's hub and board (a no-op while it is the same one). */
  async resync(): Promise<void> {
    const live = await this.lookup()
    if (live === this.live) return
    const hub = await live.hub()
    this.live = live
    this.hub = hub
    this.board = live.typing()
    for (const s of this.subs.values()) {
      s.off()
      s.off = hub.subscribe(s.userId, s.send)
    }
  }
}
