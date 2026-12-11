/**
 * Messages domain types and the storage seam (DB-backed in db-store.ts,
 * in-memory in memory-store.ts for tests).
 */

import type { CallOutcome } from './published/ports'

// The types the core reads through Messages' ports live in $lib/ports/messages (one definition).
export type { CallOutcome, CallSummary, Conversation, ConversationKind, Message, Person } from './published/ports'
import type { CallSummary, Conversation, Message, Person } from './published/ports'

/** How a call in this conversation ended (posted by Calls through its port). */
export const CALL_OUTCOMES = ['ended', 'missed', 'declined'] as const satisfies readonly CallOutcome[]

export type MessageEventKind =
  | 'message.created'
  | 'message.edited'
  | 'message.deleted'
  | 'message.reacted'
  | 'conversation.created'
  | 'conversation.read'
  | 'conversation.renamed'

export type MessageEvent = {
  id: number
  kind: MessageEventKind
  conversationId: string
  messageId: string | null
  /** conversation.read only. */
  userId: string | null
  createdAt: Date
}

export type NewEvent = Omit<MessageEvent, 'id' | 'createdAt'>

export type Reaction = { messageId: string; userId: string; emoji: string; createdAt: Date }

/** A Drive file a message carries (display snapshot; bytes + access stay in the Drive). */
export type Attachment = {
  messageId: string
  fileId: string
  position: number
  name: string
  mime: string
  size: number
  /** Set: this file is the message's dictated voice recording, this long; null for ordinary files. */
  voiceDurationMs: number | null
  /** Shared as a link (0220, Contribute 80e2808a): any Drive file, its access unchanged; false for files uploaded here. */
  link: boolean
}

export type ThreadStats = {
  replyCount: number
  lastReplyAt: Date | null
  /** Who replied (live replies), most recent first, at most THREAD_REPLIERS. */
  replierIds: string[]
}

/** How many repliers a thread summary shows (the avatars under a message). */
export const THREAD_REPLIERS = 3

export type MessagesStore = {
  insertConversation(c: Conversation, memberIds: string[]): Promise<void>
  getConversation(id: string): Promise<Conversation | null>
  findChannelByName(name: string): Promise<Conversation | null>
  findDmByKey(dmKey: string): Promise<Conversation | null>
  listChannels(): Promise<Conversation[]>
  listDmsFor(userId: string): Promise<Conversation[]>
  setPrivate(id: string, isPrivate: boolean): Promise<void>
  /** A group chat's name (DMs of three or more); null clears it. */
  setName(id: string, name: string | null): Promise<void>
  addMembers(conversationId: string, userIds: string[]): Promise<void>
  memberIds(conversationId: string): Promise<string[]>
  lastReadAt(conversationId: string, userId: string): Promise<Date | null>
  /** Upserts the member row (public channels get one on first read). */
  setLastRead(conversationId: string, userId: string, at: Date): Promise<void>
  /** When a new-message push last went to the person's devices for this conversation (null: never). */
  pushedAt(conversationId: string, userId: string): Promise<Date | null>
  /** Upserts the member row (a public channel's mentioned person may have none yet). */
  setPushed(conversationId: string, userId: string, at: Date): Promise<void>
  /** Marks `conversationId` as being viewed by the user (null: viewing nothing). */
  setViewing(userId: string, conversationId: string | null, at: Date): Promise<void>
  viewersSince(conversationId: string, since: Date): Promise<string[]>
  insertMessage(m: Message): Promise<void>
  /** Inserts a call line unless that call already has one; true = inserted. */
  insertCallLine(m: Message & { call: CallSummary }): Promise<boolean>
  getMessage(id: string): Promise<Message | null>
  /** The messages with these ids that exist (any order). */
  getMessages(ids: string[]): Promise<Message[]>
  /** Replaces the people a message mentions (the composer's @handles, resolved against the member list at post/edit). */
  setMentions(messageId: string, userIds: string[]): Promise<void>
  /** Messages (not deleted) that mention the person, newest first, at most `limit`. */
  mentionsOf(userId: string, limit: number): Promise<Message[]>
  /**
   * Stores the summary of a voice message's transcript, unless the message was deleted or its body
   * is no longer `body` (edited meanwhile); true = stored.
   */
  setVoiceSummary(id: string, body: string, summary: string): Promise<boolean>
  /** A patch that changes the body also drops its voice summary and the message's search embedding (it is re-embedded on the next search). */
  updateMessage(id: string, patch: Partial<Pick<Message, 'body' | 'editedAt' | 'deletedAt'>>): Promise<void>
  /** Live messages (any depth, non-empty body) whose body matches the full-text query, newest first. */
  keywordSearch(conversationId: string, query: string, limit: number): Promise<Message[]>
  /** Live embedded messages within `maxDistance` (cosine) of the vector, nearest first. */
  semanticSearch(conversationId: string, embedding: number[], maxDistance: number, limit: number): Promise<Message[]>
  /** Live messages with a non-empty body and no embedding yet, newest first. */
  unembedded(conversationId: string, limit: number): Promise<Message[]>
  setEmbeddings(rows: { messageId: string; embedding: number[] }[]): Promise<void>
  /** Every conversation, channels and DMs (the brain reconcile, brain-report.ts). */
  listConversations(): Promise<Conversation[]>
  /** Every live message with a non-empty body: id, conversation, author, and when its content last changed (ms). */
  brainSources(): Promise<Array<{ id: string; conversationId: string; authorId: string; version: number }>>
  /** Newest-first page of TOP-LEVEL messages strictly older than `before` (by createdAt, then id). */
  listMessagesBefore(conversationId: string, before: Message | null, limit: number): Promise<Message[]>
  /** A thread's replies, oldest first. */
  listReplies(parentId: string): Promise<Message[]>
  /** Live (not deleted) reply count, latest reply time and latest repliers per parent. */
  threadStats(parentIds: string[]): Promise<Map<string, ThreadStats>>
  /** The parent's author and everyone who replied (distinct). */
  threadParticipants(parentId: string): Promise<string[]>
  /**
   * Live messages by others created after `since` (all when since is null)
   * that are the person's business: top-level messages, plus replies in
   * threads they started or replied in.
   */
  countUnread(conversationId: string, userId: string, since: Date | null): Promise<number>
  /** Adds the reaction, or removes it when the person already reacted so; true = now present. */
  toggleReaction(messageId: string, userId: string, emoji: string, at: Date): Promise<boolean>
  reactionsFor(messageIds: string[]): Promise<Reaction[]>
  insertAttachments(rows: Attachment[]): Promise<void>
  attachmentsFor(messageIds: string[]): Promise<Attachment[]>
  /** The Drive folder registered for a scope (a conversation id, or 'root'). */
  driveFolder(scope: string): Promise<string | null>
  /** Registers the folder unless one already is; returns the registered (winning) id. */
  claimDriveFolder(scope: string, folderId: string): Promise<string>
  /**
   * Appends an event and wakes every listening process; returns its id. Ids
   * are gap-free in commit order: an id is only handed out once every lower
   * id has committed (or rolled back), so `eventsAfter(cursor)` never skips.
   */
  appendEvent(e: NewEvent): Promise<number>
  getEvent(id: number): Promise<MessageEvent | null>
  eventsAfter(id: number, limit: number): Promise<MessageEvent[]>
  /** Highest event id (0 when none): where a fresh stream starts. */
  latestEventId(): Promise<number>
}

export type Directory = {
  listPeople(): Promise<Person[]>
  /** Removed members' label ("Former member" (no name kept: GDPR, wish f3bd0f54)): for showing who wrote what only. */
  formerNames(): Promise<ReadonlyMap<string, string>>
  /** How a removed member the directory no longer lists reads, in the language of the current request. */
  formerLabel(): string
  role(userId: string): Promise<'owner' | 'admin' | 'member' | null>
}
