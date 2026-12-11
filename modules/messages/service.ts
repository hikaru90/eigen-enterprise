import type { AccessLevel, AccessPort, GrantInput } from './access-port'
import { randomUUID } from 'node:crypto'
import { mentionHandleOf } from 'eigen-sdk/official/published/coworkers/handle'
import { isSingleEmoji } from './emoji'
import { attachmentMarker, quoteSnippet, type ReplyQuote } from './quote'
import type { AttachmentDto, ConversationSummary, MessageDto, MessagePage, SentBy } from './published/ports'
import { chatImageTooLargeMessage, isCompressibleChatImage, MAX_CHAT_IMAGE_UPLOAD_BYTES, type ChatImageFile } from 'eigen-sdk/official'
import { mentionedIds } from './handles'
import { CALL_OUTCOMES, type Attachment, type CallSummary, type Conversation, type Directory, type Message, type MessagesStore, type Person } from './store'
import { startVoiceSummary, type VoiceSummaryPort } from './voice-summary'

/**
 * Messages core (plan/phase-workspace.md C1): channels and DMs between
 * members. Access: a channel goes through the access contract (public =
 * company grant, private = people/group grants, owner/admin always manage);
 * a DM is visible to its participants only. Anything a person may not see
 * answers "not found" — its existence never leaks.
 */

export type { AttachmentDto, ConversationSummary, MessageDto, MessagePage, ReactionDto, VoiceClipDto } from './published/ports'

export const MAX_BODY = 8000
export const MAX_DM_MEMBERS = 8
export const PAGE_SIZE = 50
export const MAX_ATTACHMENTS = 10
/**
 * The longest voice recording a message keeps: the recorder sends itself at 5 minutes
 * (`$lib/voice/voice-message` VOICE_MESSAGE_MAX_MS), plus the moment stopping takes.
 */
export const MAX_VOICE_CLIP_MS = 5 * 60 * 1000 + 10_000

/**
 * The reaction picker's quick row (C2). Any other single emoji is a reaction too
 * (Contribute 89815b8d): "More emoji" opens the full picker, and the server
 * accepts every RGI emoji (`$lib/messages/emoji`).
 */
export const REACTION_EMOJI = ['👍', '❤️', '😂', '🎉', '😮', '😢', '🙏', '👀', '✅', '🔥'] as const

/** Kernel audit for moderation (an owner/admin deleting someone else's message). */
/** `type` must be an event of the core's catalog (the host refuses any other). */
export type MessagesAudit = (event: { type: string; principalId: string; payload: Record<string, unknown> }) => Promise<void>

export type DriveFileInfo = { id: string; name: string; mime: string; size: number; folderId: string | null; ownerId: string }

/**
 * Messages' seam onto the Drive (C2 attachments). Folders are created by the
 * system (no creator grant) and then given the conversation's access with
 * `initFolderGrants`; files are uploaded AS the person, so the Drive's own
 * access check (edit on the folder) and size limit apply.
 */
export type AttachmentPort = {
  createSystemFolder(parentId: string | null, name: string): Promise<string>
  initFolderGrants(creatorId: string, folderId: string, grants: GrantInput[]): Promise<void>
  upload(
    actorId: string,
    folderId: string,
    file: { name: string; bytes: Uint8Array; mime: string | null },
  ): Promise<{ ok: true; file: DriveFileInfo } | { ok: false; error: string }>
  /** The file when the person may view it, else null. */
  fileInfo(actorId: string, fileId: string): Promise<DriveFileInfo | null>
  /** The file's bytes, read AS the person (the Drive's own view check applies), else null. */
  read(actorId: string, fileId: string): Promise<{ mime: string; bytes: Uint8Array } | null>
}

/** Chat images, capped and shrunk before they go to the Drive (the core's compression; wish bda5c6b4). */
export type ChatImagePort = {
  /** The normalised image, or the input itself when it is not compressible or would not shrink. */
  compress(file: ChatImageFile): Promise<ChatImageFile>
}

/** Embeddings for semantic search, through the LLM gateway (cost counted for `userId`). */
export type SearchPort = {
  embed(userId: string, texts: string[]): Promise<number[][]>
}

export type MessagesDeps = {
  store: MessagesStore
  access: AccessPort
  directory: Directory
  /** Required for moderation deletes (fails loud without it). */
  audit?: MessagesAudit
  /** Required for attachments (fails loud without it). */
  drive?: AttachmentPort
  /** Required for attachments (fails loud without it). */
  images?: ChatImagePort
  /** Required for search (fails loud without it). */
  search?: SearchPort
  /** Writes the summaries of voice messages (live.ts always wires it; without it none are written). */
  voiceSummary?: VoiceSummaryPort
  now?: () => Date
  newId?: () => string
}

export class MessagesError extends Error {
  constructor(
    readonly code: 'not_found' | 'forbidden' | 'invalid' | 'conflict',
    message: string,
  ) {
    super(message)
  }
}

/** A voice message's kept recording (played above its transcript); bytes via readVoiceClip. */



const now = (d: MessagesDeps) => (d.now ? d.now() : new Date())
const newId = (d: MessagesDeps) => (d.newId ? d.newId() : randomUUID())

/** Whether the person may see (view) or post to (edit) the conversation. */
export async function canUse(
  d: MessagesDeps,
  userId: string,
  c: Conversation,
  level: AccessLevel = 'view',
): Promise<boolean> {
  if (c.kind === 'dm') return (await d.store.memberIds(c.id)).includes(userId)
  if (c.archived && level !== 'view') return false
  return d.access.canAccess(userId, 'channel', c.id, level)
}

/**
 * The ids of the conversations among `cs` the person may see (view) or post to (edit): `canUse` for
 * each, with all the channels checked in one access read (a page listing a few hundred channels
 * per co-worker stays a few reads, not a few per channel).
 */
export async function usableAmong(
  d: MessagesDeps,
  userId: string,
  cs: readonly Conversation[],
  level: AccessLevel = 'view',
): Promise<Set<string>> {
  const out = new Set<string>()
  const channels = cs.filter((c) => c.kind !== 'dm' && !(c.archived && level !== 'view')).map((c) => c.id)
  const dms = cs.filter((c) => c.kind === 'dm')
  const [allowed, dmMembers] = await Promise.all([
    channels.length === 0 ? new Set<string>() : d.access.canAccessMany(userId, 'channel', channels, level),
    Promise.all(dms.map(async (c) => [c.id, await d.store.memberIds(c.id)] as const)),
  ])
  for (const id of allowed) out.add(id)
  for (const [id, members] of dmMembers) if (members.includes(userId)) out.add(id)
  return out
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isId = (v: string) => UUID.test(v)

async function visible(d: MessagesDeps, userId: string, id: string, level: AccessLevel = 'view') {
  const c = isId(id) ? await d.store.getConversation(id) : null
  if (!c || !(await canUse(d, userId, c, 'view'))) throw new MessagesError('not_found', 'conversation not found')
  if (level !== 'view' && !(await canUse(d, userId, c, level))) {
    throw new MessagesError('forbidden', 'you can read this conversation but not post in it')
  }
  return c
}

/**
 * The members by id (who may act: `has` is a membership check) plus, for names
 * only, removed members' kept names (Contribute 81f2b4a7).
 */
export type People = Map<string, Person> & { former: ReadonlyMap<string, string>; formerLabel: string }

export async function peopleById(d: MessagesDeps): Promise<People> {
  const [list, former] = await Promise.all([d.directory.listPeople(), d.directory.formerNames()])
  return Object.assign(new Map(list.map((p) => [p.id, p])), { former, formerLabel: d.directory.formerLabel() })
}

/** A member's name, or a removed member's as "Former member" (no name kept: GDPR, wish f3bd0f54). */
export const displayName = (people: People, id: string): string => {
  const p = people.get(id)
  return p ? p.name.trim() || p.email : (people.former.get(id) ?? people.formerLabel)
}

/** Raster images the browser shows inline (SVG is never inlined: active content). */
export const isInlineImage = (mime: string) => /^image\/(png|jpe?g|gif|webp|avif)$/i.test(mime)
/** A voice recording is stored and served as what the recorder made: any audio media type. */
const isAudio = (mime: string) => /^audio\//i.test(mime)

/** DTOs for a batch of messages: thread stats, reactions and attachments loaded once. */
export async function messageDtos(d: MessagesDeps, ms: Message[], people?: People): Promise<MessageDto[]> {
  if (ms.length === 0) return []
  const map = people ?? (await peopleById(d))
  const ids = ms.map((m) => m.id)
  const quotedIds = [...new Set(ms.flatMap((m) => (m.replyToId ? [m.replyToId] : [])))]
  const [stats, reactions, files, originals] = await Promise.all([
    d.store.threadStats(ms.filter((m) => m.parentId === null).map((m) => m.id)),
    d.store.reactionsFor(ids),
    d.store.attachmentsFor([...new Set([...ids, ...quotedIds])]),
    d.store.getMessages(quotedIds),
  ])
  const originalById = new Map(originals.map((o) => [o.id, o]))
  const quoteOf = (id: string): ReplyQuote => {
    const o = originalById.get(id)
    // A missing row is as unavailable as a deleted one: nothing of it is shown.
    if (!o || o.deletedAt) return { id, parentId: o?.parentId ?? null, deleted: true, authorId: null, authorName: null, snippet: '', attachment: null, call: false }
    return {
      id,
      parentId: o.parentId,
      deleted: false,
      authorId: o.authorId,
      authorName: displayName(map, o.authorId),
      snippet: quoteSnippet(o.body),
      attachment: attachmentMarker(files.filter((a) => a.messageId === o.id)),
      call: o.call !== null,
    }
  }
  return ms.map((m) => {
    const st = stats.get(m.id)
    const deleted = m.deletedAt !== null
    const byEmoji = new Map<string, string[]>()
    if (!deleted) {
      for (const r of reactions) {
        if (r.messageId !== m.id) continue
        byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.userId])
      }
    }
    return {
      id: m.id,
      conversationId: m.conversationId,
      authorId: m.authorId,
      authorName: displayName(map, m.authorId),
      authorImage: map.get(m.authorId)?.image ?? null,
      authorKind: map.get(m.authorId)?.kind ?? 'human',
      body: deleted ? '' : m.body,
      createdAt: m.createdAt.toISOString(),
      editedAt: m.editedAt?.toISOString() ?? null,
      deleted,
      parentId: m.parentId,
      replyCount: st?.replyCount ?? 0,
      lastReplyAt: st?.lastReplyAt?.toISOString() ?? null,
      replierIds: st?.replierIds ?? [],
      reactions: [...byEmoji].map(([emoji, userIds]) => ({
        emoji,
        userIds,
        names: userIds.map((u) => displayName(map, u)),
      })),
      attachments: deleted
        ? []
        : files
            .filter((a) => a.messageId === m.id && a.voiceDurationMs === null)
            .map((a) => ({ fileId: a.fileId, name: a.name, mime: a.mime, size: a.size, image: !a.link && isInlineImage(a.mime), link: a.link })),
      voice: deleted
        ? []
        : files.flatMap((a) =>
            a.messageId === m.id && a.voiceDurationMs !== null
              ? [{ fileId: a.fileId, mime: a.mime, size: a.size, durationMs: a.voiceDurationMs }]
              : [],
          ),
      voiceSummary: deleted ? null : (m.voiceSummary ?? null),
      call: deleted ? null : m.call,
      replyTo: m.replyToId ? quoteOf(m.replyToId) : null,
      sentBy: m.sentBy ?? null,
    }
  })
}

export async function messageDto(d: MessagesDeps, m: Message, people?: People): Promise<MessageDto> {
  return (await messageDtos(d, [m], people))[0]
}

export async function unreadFor(d: MessagesDeps, userId: string, conversationId: string): Promise<number> {
  return d.store.countUnread(conversationId, userId, await d.store.lastReadAt(conversationId, userId))
}

/** A conversation's name as `userId` sees it: the channel's name, or the DM's other participants. */
export async function conversationTitle(
  d: MessagesDeps,
  userId: string,
  c: Conversation,
  people?: People,
  memberIds?: string[],
): Promise<string> {
  if (c.kind !== 'dm') return c.name ?? ''
  if (c.name) return c.name
  const map = people ?? (await peopleById(d))
  const others = (memberIds ?? (await d.store.memberIds(c.id))).filter((u) => u !== userId)
  return others.length === 0 ? 'Just you' : others.map((u) => displayName(map, u)).join(', ')
}

export async function summarize(
  d: MessagesDeps,
  userId: string,
  c: Conversation,
  people?: People,
): Promise<ConversationSummary> {
  const memberIds = c.kind === 'dm' ? await d.store.memberIds(c.id) : []
  return {
    id: c.id,
    kind: c.kind,
    title: await conversationTitle(d, userId, c, people, memberIds),
    topic: c.topic,
    private: c.private,
    unread: await unreadFor(d, userId, c.id),
    memberIds,
    named: c.kind === 'dm' && c.name !== null,
  }
}

/** Channels the person may see, then their DMs, each with its unread count. */
export async function listConversations(d: MessagesDeps, userId: string): Promise<ConversationSummary[]> {
  const people = await peopleById(d)
  const channels: Conversation[] = []
  for (const c of await d.store.listChannels()) {
    if (!c.archived && (await canUse(d, userId, c))) channels.push(c)
  }
  channels.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
  const dms = (await d.store.listDmsFor(userId)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  const out: ConversationSummary[] = []
  for (const c of [...channels, ...dms]) out.push(await summarize(d, userId, c, people))
  return out
}

export type CreateChannelInput = {
  name: string
  topic?: string
  private: boolean
  userIds?: string[]
  groupIds?: string[]
}

export function normalizeChannelName(raw: string): string {
  const name = raw.trim().replace(/^#+/, '').trim()
  if (name.length === 0) throw new MessagesError('invalid', 'a channel needs a name')
  if (name.length > 80) throw new MessagesError('invalid', 'channel names are at most 80 characters')
  return name
}

export async function createChannel(
  d: MessagesDeps,
  actorId: string,
  input: CreateChannelInput,
): Promise<ConversationSummary> {
  if (!(await d.directory.role(actorId))) throw new MessagesError('forbidden', 'only members can create channels')
  const name = normalizeChannelName(input.name)
  if (await d.store.findChannelByName(name)) throw new MessagesError('conflict', `#${name} already exists`)
  const people = await peopleById(d)
  const userIds = [...new Set(input.userIds ?? [])].filter((u) => u !== actorId)
  const unknown = userIds.filter((u) => !people.has(u))
  if (unknown.length > 0) throw new MessagesError('invalid', `unknown people: ${unknown.join(', ')}`)
  const groupIds = [...new Set(input.groupIds ?? [])]
  if (!input.private && (userIds.length > 0 || groupIds.length > 0)) {
    throw new MessagesError('invalid', 'a public channel is open to everyone; invite people to private channels')
  }

  const c: Conversation = {
    id: newId(d),
    kind: 'channel',
    name,
    topic: (input.topic ?? '').trim(),
    private: input.private,
    archived: false,
    dmKey: null,
    createdBy: actorId,
    createdAt: now(d),
  }
  await d.store.insertConversation(c, [actorId])
  const grants: GrantInput[] = [{ subject: { kind: 'user', userId: actorId }, level: 'manage' }]
  if (!input.private) grants.push({ subject: { kind: 'company' }, level: 'edit' })
  for (const userId of userIds) grants.push({ subject: { kind: 'user', userId }, level: 'edit' })
  for (const groupId of groupIds) grants.push({ subject: { kind: 'group', groupId }, level: 'edit' })
  await d.access.initGrants(actorId, 'channel', c.id, grants)
  await d.store.appendEvent({ kind: 'conversation.created', conversationId: c.id, messageId: null, userId: null })
  return summarize(d, actorId, c, people)
}

/** The smallest direct message that is a group chat (and so may carry a name). */
export const GROUP_CHAT_MIN = 3
export const MAX_GROUP_NAME = 80

/**
 * Names a group chat (wish 2734a371): any of its members may; an empty name
 * clears it, and the title is the other people again. Channels keep their
 * channel name; a two-person DM is just the other person.
 */
export async function renameConversation(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  rawName: string,
): Promise<ConversationSummary> {
  const c = await visible(d, actorId, conversationId)
  if (c.kind !== 'dm') throw new MessagesError('invalid', 'only group chats can be renamed here')
  if ((await d.store.memberIds(c.id)).length < GROUP_CHAT_MIN) {
    throw new MessagesError('invalid', 'only group chats (three or more people) have a name')
  }
  const name = rawName.trim()
  if (name.length > MAX_GROUP_NAME) throw new MessagesError('invalid', `group chat names are at most ${MAX_GROUP_NAME} characters`)
  await d.store.setName(c.id, name.length === 0 ? null : name)
  await d.store.appendEvent({ kind: 'conversation.renamed', conversationId: c.id, messageId: null, userId: null })
  return summarize(d, actorId, { ...c, name: name.length === 0 ? null : name })
}

export const dmKeyOf = (userIds: readonly string[]) => [...new Set(userIds)].sort().join(',')

/** Opens the DM for exactly this member set (the actor included), creating it once. */
export async function openDm(d: MessagesDeps, actorId: string, otherIds: string[]): Promise<ConversationSummary> {
  const people = await peopleById(d)
  if (!people.has(actorId)) throw new MessagesError('forbidden', 'only members can send direct messages')
  const memberIds = [...new Set([actorId, ...otherIds])]
  if (memberIds.length < 2) throw new MessagesError('invalid', 'pick at least one other person')
  if (memberIds.length > MAX_DM_MEMBERS) {
    throw new MessagesError('invalid', `a direct message has at most ${MAX_DM_MEMBERS} people; use a channel`)
  }
  const unknown = memberIds.filter((u) => !people.has(u))
  if (unknown.length > 0) throw new MessagesError('invalid', `unknown people: ${unknown.join(', ')}`)
  const dmKey = dmKeyOf(memberIds)
  const existing = await d.store.findDmByKey(dmKey)
  if (existing) return summarize(d, actorId, existing, people)
  const c: Conversation = {
    id: newId(d),
    kind: 'dm',
    name: null,
    topic: '',
    private: true,
    archived: false,
    dmKey,
    createdBy: actorId,
    createdAt: now(d),
  }
  await d.store.insertConversation(c, memberIds)
  await d.store.appendEvent({ kind: 'conversation.created', conversationId: c.id, messageId: null, userId: null })
  return summarize(d, actorId, c, people)
}

export function normalizeBody(raw: string): string {
  const body = raw.replace(/\s+$/, '').replace(/^\s*\n/, '')
  if (body.trim().length === 0) throw new MessagesError('invalid', 'a message cannot be empty')
  if (body.length > MAX_BODY) throw new MessagesError('invalid', `messages are at most ${MAX_BODY} characters`)
  return body
}

export type PostOptions = {
  parentId?: string | null
  /**
   * A Drive file shared as a link (Contribute 80e2808a): any file the writer may open, wherever it
   * lives. The message carries an in-app card; its access stays the Drive's (nobody gains access).
   */
  fileLinkId?: string | null
  /** The message this one quotes ("Reply"): any live message of the same conversation. */
  replyToId?: string | null
  attachmentIds?: string[]
  /**
   * The dictated recording(s) the body was transcribed from, uploaded like attachments
   * (./attachments) and kept for playback; `durationMs` is the recorder's own measure
   * (a recorder's WebM carries no length).
   */
  voiceClips?: VoiceClipInput[]
  /** The AI that wrote it (from the posting principal, wish 49a4c24a); absent = the author typed it. */
  sentBy?: SentBy | null
}

export type VoiceClipInput = { fileId: string; durationMs: number }

export async function postMessage(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  rawBody: string,
  opts: PostOptions = {},
): Promise<{ message: MessageDto; conversation: Conversation; parent: MessageDto | null }> {
  const attachmentIds = [...new Set(opts.attachmentIds ?? [])]
  const voiceClips = opts.voiceClips ?? []
  const voiceIds = [...new Set(voiceClips.map((v) => v.fileId))]
  const linkId = opts.fileLinkId ?? null
  if (
    voiceIds.length !== voiceClips.length ||
    voiceIds.some((id) => attachmentIds.includes(id)) ||
    (linkId !== null && (attachmentIds.includes(linkId) || voiceIds.includes(linkId)))
  ) {
    throw new MessagesError('invalid', 'a file is attached once: as a file or as a voice recording')
  }
  for (const v of voiceClips) {
    if (!Number.isInteger(v.durationMs) || v.durationMs < 1 || v.durationMs > MAX_VOICE_CLIP_MS) {
      throw new MessagesError('invalid', `a voice recording is 1 ms to ${MAX_VOICE_CLIP_MS} ms long`)
    }
  }
  if (attachmentIds.length + voiceIds.length + (linkId === null ? 0 : 1) > MAX_ATTACHMENTS) {
    throw new MessagesError('invalid', `a message carries at most ${MAX_ATTACHMENTS} files`)
  }
  const hasFiles = attachmentIds.length + voiceIds.length > 0 || linkId !== null
  const body = hasFiles && rawBody.trim() === '' ? '' : normalizeBody(rawBody)
  const c = await visible(d, actorId, conversationId, 'edit')
  let parent: Message | null = null
  if (opts.parentId) {
    parent = isId(opts.parentId) ? await d.store.getMessage(opts.parentId) : null
    if (!parent || parent.conversationId !== c.id) throw new MessagesError('not_found', 'message not found')
    if (parent.parentId !== null) throw new MessagesError('invalid', 'reply to the thread’s first message')
    if (parent.deletedAt) throw new MessagesError('invalid', 'that message was deleted')
  }
  let replyTo: Message | null = null
  if (opts.replyToId) {
    replyTo = isId(opts.replyToId) ? await d.store.getMessage(opts.replyToId) : null
    // Another conversation's message answers "not found": its existence never leaks.
    if (!replyTo || replyTo.conversationId !== c.id) throw new MessagesError('not_found', 'the message you reply to was not found')
    if (replyTo.deletedAt) throw new MessagesError('invalid', 'the message you reply to was deleted')
  }
  const recordings = await attachableFiles(d, actorId, c, voiceIds)
  if (recordings.some((f) => !isAudio(f.mime))) throw new MessagesError('invalid', 'a voice recording must be an audio file')
  const files = await attachableFiles(d, actorId, c, attachmentIds)
  const linked = linkId === null ? null : await linkableFile(d, actorId, linkId)
  const m: Message = {
    id: newId(d),
    conversationId: c.id,
    authorId: actorId,
    body,
    parentId: parent?.id ?? null,
    replyToId: replyTo?.id ?? null,
    createdAt: now(d),
    editedAt: null,
    deletedAt: null,
    call: null,
    sentBy: opts.sentBy ?? null,
  }
  await d.store.insertMessage(m)
  await recordMentions(d, c, m.id, body)
  // The recording comes first (it is played above the transcript), then the ordinary files.
  const durationOf = new Map(voiceClips.map((v) => [v.fileId, v.durationMs]))
  await d.store.insertAttachments(
    [...recordings, ...files, ...(linked ? [linked] : [])].map(
      (f, position): Attachment => ({
        messageId: m.id,
        fileId: f.id,
        position,
        name: f.name,
        mime: f.mime,
        size: f.size,
        voiceDurationMs: durationOf.get(f.id) ?? null,
        link: f === linked,
      }),
    ),
  )
  // A thread reply leaves the main log's read state alone (the reply is not in it).
  if (!parent) await d.store.setLastRead(c.id, actorId, m.createdAt)
  await d.store.appendEvent({ kind: 'message.created', conversationId: c.id, messageId: m.id, userId: null })
  if (recordings.length > 0) startVoiceSummary(d, m.id)
  const people = await peopleById(d)
  return {
    message: await messageDto(d, m, people),
    conversation: c,
    parent: parent ? await messageDto(d, parent, people) : null,
  }
}

/** Files the actor uploaded into this conversation's folder (anything else is refused). */
async function attachableFiles(d: MessagesDeps, actorId: string, c: Conversation, ids: string[]): Promise<DriveFileInfo[]> {
  if (ids.length === 0) return []
  const drive = requireDrive(d)
  const folderId = await d.store.driveFolder(c.id)
  const out: DriveFileInfo[] = []
  for (const id of ids) {
    const f = await drive.fileInfo(actorId, id)
    if (!f || folderId === null || f.folderId !== folderId || f.ownerId !== actorId) {
      throw new MessagesError('invalid', 'attach files by uploading them to this conversation')
    }
    out.push(f)
  }
  return out
}

/** A file shared as a link: any Drive file the writer may open (else "not found": its existence never leaks). */
async function linkableFile(d: MessagesDeps, actorId: string, fileId: string): Promise<DriveFileInfo> {
  const f = await requireDrive(d).fileInfo(actorId, fileId)
  if (!f) throw new MessagesError('not_found', 'file not found')
  return f
}

export type MemberRef = { id: string; name: string }

/** The conversation's members (everyone who may read it; but the sharer) the Drive would not let open the file. */
export async function membersWithoutFileAccess(d: MessagesDeps, c: Conversation, fileId: string, sharerId: string): Promise<MemberRef[]> {
  const drive = requireDrive(d)
  const out: MemberRef[] = []
  for (const p of await conversationMembers(d, sharerId, c.id)) {
    if (p.id === sharerId) continue
    if (!(await drive.fileInfo(p.id, fileId))) out.push({ id: p.id, name: p.name.trim() || p.email })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export type FileLinkAccess = { fileId: string; canOpen: boolean; membersWithoutAccess: MemberRef[] }

/**
 * The Drive files a message shares as links, as the reader sees them: whether they may open each,
 * and — for the sharer only — which members may not (so they can share it with them in the Drive).
 */
export async function fileLinkAccess(d: MessagesDeps, actorId: string, messageId: string): Promise<FileLinkAccess[]> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m) throw new MessagesError('not_found', 'message not found')
  const c = await visible(d, actorId, m.conversationId)
  if (m.deletedAt) return []
  const drive = requireDrive(d)
  const out: FileLinkAccess[] = []
  for (const a of (await d.store.attachmentsFor([m.id])).filter((x) => x.link)) {
    out.push({
      fileId: a.fileId,
      canOpen: (await drive.fileInfo(actorId, a.fileId)) !== null,
      membersWithoutAccess: actorId === m.authorId ? await membersWithoutFileAccess(d, c, a.fileId, actorId) : [],
    })
  }
  return out
}

export type MessageFile = { fileId: string; name: string; size: number; canOpen: boolean }

/**
 * A message's files (uploaded and linked; not its voice recording) as the reader sees
 * them, for "Download all" (wish 6d0f6655): only to people who may see the conversation;
 * `canOpen` is the Drive's own view check for each file, as the reader.
 */
export async function messageFiles(
  d: MessagesDeps,
  actorId: string,
  messageId: string,
): Promise<{ conversationId: string; files: MessageFile[] }> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m) throw new MessagesError('not_found', 'message not found')
  await visible(d, actorId, m.conversationId)
  if (m.deletedAt) return { conversationId: m.conversationId, files: [] }
  const drive = requireDrive(d)
  const files: MessageFile[] = []
  for (const a of (await d.store.attachmentsFor([m.id])).filter((x) => x.voiceDurationMs === null)) {
    files.push({ fileId: a.fileId, name: a.name, size: a.size, canOpen: (await drive.fileInfo(actorId, a.fileId)) !== null })
  }
  return { conversationId: m.conversationId, files }
}

/** A message file's bytes, read AS the person (the Drive's view check applies). */
export async function readMessageFile(d: MessagesDeps, actorId: string, fileId: string): Promise<Uint8Array> {
  const file = await requireDrive(d).read(actorId, fileId)
  if (!file) throw new MessagesError('not_found', 'file not found')
  return file.bytes
}

function requireDrive(d: MessagesDeps): AttachmentPort {
  if (!d.drive) throw new Error('messages: attachments need the Drive port (deps.drive), none is wired')
  return d.drive
}

function requireImages(d: MessagesDeps): ChatImagePort {
  if (!d.images) throw new Error('messages: attachments need the chat-image port (deps.images), none is wired')
  return d.images
}

/** "Messages / #general" (or "Messages / DM · Bea, Carl"): the conversation's Drive folder, created on first use. */
export async function conversationFolder(d: MessagesDeps, actorId: string, c: Conversation): Promise<string> {
  const existing = await d.store.driveFolder(c.id)
  if (existing) return existing
  const drive = requireDrive(d)
  let root = await d.store.driveFolder('root')
  if (!root) root = await d.store.claimDriveFolder('root', await drive.createSystemFolder(null, 'Messages'))
  let name = `#${c.name}`
  let grants: GrantInput[]
  if (c.kind === 'dm') {
    const memberIds = await d.store.memberIds(c.id)
    const people = await peopleById(d)
    name = `DM · ${memberIds.map((u) => displayName(people, u)).sort().join(', ')}`.slice(0, 200)
    grants = memberIds.map((userId) => ({ subject: { kind: 'user', userId }, level: 'edit' }))
  } else {
    // The channel's access, mirrored: the same subjects at the same levels.
    grants = (await d.access.listGrants(actorId, 'channel', c.id)).map((g) => ({ subject: g.subject, level: g.level }))
  }
  const folderId = await drive.createSystemFolder(root, name)
  await drive.initFolderGrants(actorId, folderId, grants)
  const winner = await d.store.claimDriveFolder(c.id, folderId)
  if (winner !== folderId) console.warn('[messages] concurrent first attachment: an empty folder was left unused', { folderId, winner })
  return winner
}

export type UploadedAttachment = AttachmentDto

/** Uploads files into the conversation's Drive folder (the Drive's size limit applies per file; images are capped and compressed first). */
export async function uploadAttachments(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  files: Array<{ name: string; bytes: Uint8Array; mime: string | null }>,
): Promise<{ uploaded: UploadedAttachment[]; errors: string[] }> {
  const c = await visible(d, actorId, conversationId, 'edit')
  if (files.length === 0) throw new MessagesError('invalid', 'choose at least one file')
  if (files.length > MAX_ATTACHMENTS) throw new MessagesError('invalid', `attach at most ${MAX_ATTACHMENTS} files at once`)
  const drive = requireDrive(d)
  const images = requireImages(d)
  const folderId = await conversationFolder(d, actorId, c)
  const uploaded: UploadedAttachment[] = []
  const errors: string[] = []
  for (const raw of files) {
    // Chat images: capped, then shrunk (long edge, WebP q90 / lossless with transparency) — wish bda5c6b4.
    if (isCompressibleChatImage(raw.mime) && raw.bytes.byteLength > MAX_CHAT_IMAGE_UPLOAD_BYTES) {
      errors.push(chatImageTooLargeMessage(raw.name, raw.bytes.byteLength))
      continue
    }
    let f: typeof raw
    try {
      f = await images.compress(raw)
    } catch (err) {
      errors.push(`“${raw.name}” is not a readable image (${err instanceof Error ? err.message : String(err)}).`)
      continue
    }
    const r = await drive.upload(actorId, folderId, f)
    if (r.ok) uploaded.push({ fileId: r.file.id, name: r.file.name, mime: r.file.mime, size: r.file.size, image: isInlineImage(r.file.mime), link: false })
    else errors.push(r.error)
  }
  return { uploaded, errors }
}

/**
 * A voice message's recording, for playback: only to people who may see the conversation
 * (anyone else gets "not found", like the message itself), only a live message's own
 * recording, and read from the Drive AS the person, so the folder's access holds as well.
 */
export async function readVoiceClip(
  d: MessagesDeps,
  actorId: string,
  messageId: string,
  fileId: string,
): Promise<{ mime: string; bytes: Uint8Array }> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'voice message not found')
  await visible(d, actorId, m.conversationId)
  const clip = (await d.store.attachmentsFor([m.id])).find((a) => a.fileId === fileId && a.voiceDurationMs !== null)
  if (!clip) throw new MessagesError('not_found', 'voice message not found')
  const file = await requireDrive(d).read(actorId, clip.fileId)
  if (!file) throw new MessagesError('not_found', 'voice message not found')
  return { mime: clip.mime, bytes: file.bytes }
}


/** One page, oldest first; `beforeId` pages further back ("load earlier"). */
export async function listMessages(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  opts: { beforeId?: string | null; limit?: number } = {},
): Promise<MessagePage> {
  return messagePage(d, await visible(d, actorId, conversationId), opts)
}

/** A page of `c` — callers have already decided the reader may see it. */
export async function messagePage(
  d: MessagesDeps,
  c: Conversation,
  opts: { beforeId?: string | null; limit?: number } = {},
): Promise<MessagePage> {
  const limit = Math.min(Math.max(opts.limit ?? PAGE_SIZE, 1), 200)
  let before: Message | null = null
  if (opts.beforeId) {
    before = isId(opts.beforeId) ? await d.store.getMessage(opts.beforeId) : null
    if (!before || before.conversationId !== c.id) throw new MessagesError('invalid', 'unknown cursor')
  }
  if (before && before.parentId !== null) throw new MessagesError('invalid', 'unknown cursor')
  const rows = await d.store.listMessagesBefore(c.id, before, limit + 1)
  return {
    hasMore: rows.length > limit,
    messages: await messageDtos(d, rows.slice(0, limit).reverse()),
  }
}

/** A thread: its first message and every reply, oldest first. */
export async function listThread(
  d: MessagesDeps,
  actorId: string,
  parentId: string,
): Promise<{ parent: MessageDto; replies: MessageDto[] }> {
  const parent = isId(parentId) ? await d.store.getMessage(parentId) : null
  if (!parent || parent.parentId !== null) throw new MessagesError('not_found', 'message not found')
  await visible(d, actorId, parent.conversationId)
  const people = await peopleById(d)
  const [p, ...replies] = await messageDtos(d, [parent, ...(await d.store.listReplies(parent.id))], people)
  return { parent: p, replies }
}

/** Toggles the actor's reaction; returns the message as everyone now sees it. */
export async function toggleReaction(d: MessagesDeps, actorId: string, messageId: string, emoji: string): Promise<MessageDto> {
  if (!isSingleEmoji(emoji)) throw new MessagesError('invalid', 'a reaction is one emoji')
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'message not found')
  await visible(d, actorId, m.conversationId, 'edit')
  await d.store.toggleReaction(m.id, actorId, emoji, now(d))
  await d.store.appendEvent({ kind: 'message.reacted', conversationId: m.conversationId, messageId: m.id, userId: actorId })
  return messageDto(d, m)
}

/**
 * Who is in a conversation (the header's member count and avatars): a DM's
 * participants; for a channel, every member who may read it (a public
 * channel = everyone; a private one = its people and groups, plus owner/admin).
 * Each carries `handle`, the @token that reaches them (the composer's @
 * suggestions insert it; an agent writes it the same way).
 */
export async function conversationMembers(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
): Promise<Array<Person & { handle: string }>> {
  const c = await visible(d, actorId, conversationId)
  const people = await d.directory.listPeople()
  const withHandle = (p: Person) => ({ ...p, handle: mentionHandleOf(p) })
  if (c.kind === 'dm') {
    const ids = new Set(await d.store.memberIds(c.id))
    return people.filter((p) => ids.has(p.id)).map(withHandle)
  }
  const out: Array<Person & { handle: string }> = []
  for (const p of people) if (await canUse(d, p.id, c, 'view')) out.push(withHandle(p))
  return out
}

/**
 * Marks the conversation read. `clearPushes`: a new-message push reached the person's devices
 * since their last read, so the caller tells every device to close it and update the badge
 * (wish 0c009f9c: read on one device, gone on all — notify.ts clearReadNotifications).
 */
export async function markRead(d: MessagesDeps, actorId: string, conversationId: string): Promise<{ clearPushes: boolean }> {
  const c = await visible(d, actorId, conversationId)
  const [lastRead, pushed] = await Promise.all([d.store.lastReadAt(c.id, actorId), d.store.pushedAt(c.id, actorId)])
  await d.store.setLastRead(c.id, actorId, now(d))
  await d.store.appendEvent({ kind: 'conversation.read', conversationId: c.id, messageId: null, userId: actorId })
  return { clearPushes: pushed !== null && (lastRead === null || pushed.getTime() > lastRead.getTime()) }
}

export async function setViewing(d: MessagesDeps, actorId: string, conversationId: string | null): Promise<void> {
  if (conversationId) await visible(d, actorId, conversationId)
  await d.store.setViewing(actorId, conversationId, now(d))
}

async function ownMessage(d: MessagesDeps, actorId: string, messageId: string): Promise<Message> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'message not found')
  await visible(d, actorId, m.conversationId)
  if (m.authorId !== actorId) throw new MessagesError('forbidden', 'you can only change your own messages')
  return m
}

/** Who a channel message names, for the bell (message_mentions); a DM records none. */
async function recordMentions(d: MessagesDeps, c: Conversation, messageId: string, body: string): Promise<void> {
  if (c.kind !== 'channel') return
  await d.store.setMentions(messageId, mentionedIds(body, await d.directory.listPeople()))
}

export async function editMessage(d: MessagesDeps, actorId: string, messageId: string, rawBody: string) {
  const m = await ownMessage(d, actorId, messageId)
  if (m.call) throw new MessagesError('invalid', 'a call line cannot be edited')
  const files = await d.store.attachmentsFor([m.id])
  const hasFiles = files.length > 0
  const body = hasFiles && rawBody.trim() === '' ? '' : normalizeBody(rawBody)
  await d.store.updateMessage(m.id, { body, editedAt: now(d) })
  const c = await d.store.getConversation(m.conversationId)
  if (c) await recordMentions(d, c, m.id, body)
  await d.store.appendEvent({ kind: 'message.edited', conversationId: m.conversationId, messageId: m.id, userId: null })
  // The old summary went with the old text.
  if (files.some((f) => f.voiceDurationMs !== null)) startVoiceSummary(d, m.id)
}

/** Whether the actor may delete this message: their own, or (owner/admin) anyone's in a channel. */
export async function canDelete(d: MessagesDeps, actorId: string, m: Message, c: Conversation): Promise<boolean> {
  if (m.authorId === actorId) return true
  return c.kind === 'channel' && isModerator(await d.directory.role(actorId))
}

const isModerator = (role: string | null) => role === 'owner' || role === 'admin'

/**
 * Deletes a message: the author's own anywhere; an owner/admin may delete any
 * message in a channel (moderation, audited as messages.message_moderated).
 * DMs are never moderated — only their authors delete there.
 */
export async function deleteMessage(d: MessagesDeps, actorId: string, messageId: string) {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'message not found')
  const c = await visible(d, actorId, m.conversationId)
  if (!(await canDelete(d, actorId, m, c))) throw new MessagesError('forbidden', 'you can only delete your own messages')
  const moderated = m.authorId !== actorId
  const audit = d.audit
  if (moderated && !audit) {
    throw new Error('messages: moderation deletes need the audit sink (deps.audit), none is wired')
  }
  await d.store.updateMessage(m.id, { deletedAt: now(d) })
  if (moderated && audit) {
    await audit({
      type: 'messages.message_moderated',
      principalId: actorId,
      payload: { conversationId: c.id, channel: c.name, messageId: m.id, authorId: m.authorId },
    })
  }
  await d.store.appendEvent({ kind: 'message.deleted', conversationId: m.conversationId, messageId: m.id, userId: null })
}

export type CallLineInput = {
  conversationId: string
  /** Who started the call (the line shows them as its author). */
  authorId: string
  call: CallSummary
}

/**
 * A call line (plan/video-calls.md §2): Calls tells the composition root a
 * DM/channel call ended; this posts one top-level message carrying the
 * structured outcome (empty body). Trusted caller, so no access check — the
 * call itself was only possible for the conversation's members. Once per
 * call: a second post returns null and changes nothing.
 */
export async function postCallLine(d: MessagesDeps, input: CallLineInput): Promise<MessageDto | null> {
  const { callId, outcome, durationSeconds } = input.call
  if (!isId(callId)) throw new MessagesError('invalid', 'a call line needs the call id')
  if (!(CALL_OUTCOMES as readonly string[]).includes(outcome)) throw new MessagesError('invalid', `unknown call outcome: ${String(outcome)}`)
  if (outcome === 'ended') {
    if (durationSeconds === null || !Number.isInteger(durationSeconds) || durationSeconds < 0) {
      throw new MessagesError('invalid', 'an answered call line needs its duration in whole seconds')
    }
  } else if (durationSeconds !== null) {
    throw new MessagesError('invalid', `a ${outcome} call has no duration`)
  }
  const c = isId(input.conversationId) ? await d.store.getConversation(input.conversationId) : null
  if (!c) throw new MessagesError('not_found', 'conversation not found')
  const m: Message & { call: CallSummary } = {
    id: newId(d),
    conversationId: c.id,
    authorId: input.authorId,
    body: '',
    parentId: null,
    replyToId: null,
    createdAt: now(d),
    editedAt: null,
    deletedAt: null,
    call: { callId, outcome, durationSeconds },
  }
  if (!(await d.store.insertCallLine(m))) return null
  await d.store.appendEvent({ kind: 'message.created', conversationId: c.id, messageId: m.id, userId: null })
  return messageDto(d, m)
}
