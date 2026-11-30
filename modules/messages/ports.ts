import type { MessagesDeps } from './service'
import type { MessagesCallContexts, MessagesCallLog, MessagesChat, MessagesLive } from '$lib/ports/messages'
import { mentionsOf } from './mentions'
import { canUse, conversationMembers, isId, listConversations, listMessages, listThread, postCallLine, usableAmong } from './service'
import { typingBoard } from './typing'

/**
 * The ports Messages gives the core and other modules (plan/phase-module-releases.md §11; types in
 * $lib/ports/messages). Each is built over a deps loader, so specs pass a fixture's deps and the
 * live wiring passes `messagesDeps` (official.ts).
 */

/** `messages.chat`: reads under Messages' own access rules. */
export function messagesChat(load: () => Promise<MessagesDeps>): MessagesChat {
  return {
    isId,
    getConversation: async (id) => (await load()).store.getConversation(id),
    getMessage: async (id) => (await load()).store.getMessage(id),
    memberIds: async (conversationId) => (await load()).store.memberIds(conversationId),
    listPeople: async () => (await load()).directory.listPeople(),
    role: async (userId) => (await load()).directory.role(userId),
    listChannels: async () => (await load()).store.listChannels(),
    listDmsFor: async (userId) => (await load()).store.listDmsFor(userId),
    canUse: async (userId, c, level) => canUse(await load(), userId, c, level),
    usableAmong: async (userId, cs, level) => usableAmong(await load(), userId, cs, level),
    listMessages: async (readerId, conversationId, opts) => listMessages(await load(), readerId, conversationId, opts),
    listThread: async (readerId, parentId) => listThread(await load(), readerId, parentId),
    async unreadSeed(userId) {
      const d = await load()
      const cursor = await d.store.latestEventId()
      const conversations = await listConversations(d, userId)
      return { cursor, byConversation: Object.fromEntries(conversations.map((c) => [c.id, c.unread])) }
    },
    mentionsOf: async (userId) => mentionsOf(await load(), userId),
  }
}

/** `messages.live`: this process's hub and typing board. */
export function messagesLive(): MessagesLive {
  return {
    hub: async () => (await import('./live')).messagesHub(),
    typing: () => typingBoard(),
  }
}

// ─── Calls ↔ Messages (plan/video-calls.md §2) ───────────────────────────────
// Who may be in a DM/channel call is Messages' answer; Calls codes against its MessagesCallContexts
// and reaches these through the `messages.calls` port, so neither module imports the other.

/** MessagesCallContexts over Messages' own access rules (a DM's people; a channel's readers). */
export function callContextsFromMessages(load: () => Promise<MessagesDeps>): MessagesCallContexts {
  const conversation = async (kind: 'dm' | 'channel', id: string) => {
    if (!isId(id)) return null
    const d = await load()
    const c = await d.store.getConversation(id)
    return c && c.kind === kind ? { d, c } : null
  }
  return {
    async open(actorId, kind, id) {
      const found = await conversation(kind, id)
      // Starting a call is like posting: archived channels and read-only members cannot.
      if (!found || !(await canUse(found.d, actorId, found.c, 'edit'))) return null
      const members = await conversationMembers(found.d, actorId, found.c.id)
      const title =
        found.c.kind === 'channel'
          ? `#${found.c.name}`
          : members.map((p) => p.name.trim() || p.email).join(', ')
      return { title, memberIds: members.map((p) => p.id) }
    },
    async isMember(userId, kind, id) {
      const found = await conversation(kind, id)
      return !!found && (await canUse(found.d, userId, found.c, 'view'))
    },
  }
}

/**
 * MessagesCallLog into Messages: a DM/channel call that is over becomes one call
 * line in that conversation ("Call, 4 min" / "Missed call"), structured data
 * on the message, once per call (a repeat is a no-op on the Messages side).
 */
export function callLogToMessages(load: () => Promise<MessagesDeps>): MessagesCallLog {
  return {
    async callEnded(ended) {
      await postCallLine(await load(), {
        conversationId: ended.contextId,
        authorId: ended.startedBy,
        call: {
          callId: ended.callId,
          outcome: ended.outcome,
          durationSeconds: ended.durationSeconds,
        },
      })
    },
  }
}
