import { THREAD_REPLIERS, type Attachment, type CallSummary, type Conversation, type Directory, type Message, type MessageEvent, type MessagesStore, type NewEvent, type Person, type Reaction, type ThreadStats } from './store'

type MemberRow = { lastReadAt: Date | null; viewingAt: Date | null; pushedAt?: Date | null }

/** In-memory MessagesStore (tests). `onEvent` stands in for pg_notify. */
export class MemoryMessagesStore implements MessagesStore {
  conversations = new Map<string, Conversation>()
  members = new Map<string, Map<string, MemberRow>>()
  messages = new Map<string, Message>()
  events: MessageEvent[] = []
  reactions: Reaction[] = []
  attachments: Attachment[] = []
  folders = new Map<string, string>()
  mentions = new Map<string, string[]>()
  embeddings = new Map<string, number[]>()
  onEvent: ((id: number) => void) | null = null

  private rows(id: string) {
    let m = this.members.get(id)
    if (!m) this.members.set(id, (m = new Map()))
    return m
  }

  async insertConversation(c: Conversation, memberIds: string[]) {
    if (c.dmKey && [...this.conversations.values()].some((x) => x.dmKey === c.dmKey)) throw new Error('dm_key taken')
    this.conversations.set(c.id, { ...c })
    await this.addMembers(c.id, memberIds)
  }
  async getConversation(id: string) {
    return this.conversations.get(id) ?? null
  }
  async findChannelByName(name: string) {
    const n = name.toLowerCase()
    return [...this.conversations.values()].find((c) => c.kind === 'channel' && c.name?.toLowerCase() === n) ?? null
  }
  async findDmByKey(dmKey: string) {
    return [...this.conversations.values()].find((c) => c.dmKey === dmKey) ?? null
  }
  async listChannels() {
    return [...this.conversations.values()].filter((c) => c.kind === 'channel')
  }
  async listConversations() {
    return [...this.conversations.values()]
  }
  async brainSources() {
    return [...this.messages.values()]
      .filter((m) => m.deletedAt === null && m.body !== '')
      .map((m) => ({ id: m.id, conversationId: m.conversationId, authorId: m.authorId, version: (m.editedAt ?? m.createdAt).getTime() }))
  }
  async listDmsFor(userId: string) {
    return [...this.conversations.values()].filter((c) => c.kind === 'dm' && this.rows(c.id).has(userId))
  }
  async setPrivate(id: string, isPrivate: boolean) {
    const c = this.conversations.get(id)
    if (c) c.private = isPrivate
  }
  async setName(id: string, name: string | null) {
    const c = this.conversations.get(id)
    if (c) c.name = name
  }
  async addMembers(id: string, userIds: string[]) {
    const rows = this.rows(id)
    for (const u of userIds) if (!rows.has(u)) rows.set(u, { lastReadAt: null, viewingAt: null })
  }
  async memberIds(id: string) {
    return [...this.rows(id).keys()]
  }
  async lastReadAt(id: string, userId: string) {
    return this.rows(id).get(userId)?.lastReadAt ?? null
  }
  async setLastRead(id: string, userId: string, at: Date) {
    const rows = this.rows(id)
    rows.set(userId, { viewingAt: null, ...rows.get(userId), lastReadAt: at })
  }
  async pushedAt(id: string, userId: string) {
    return this.rows(id).get(userId)?.pushedAt ?? null
  }
  async setPushed(id: string, userId: string, at: Date) {
    const rows = this.rows(id)
    rows.set(userId, { lastReadAt: null, viewingAt: null, ...rows.get(userId), pushedAt: at })
  }
  async setViewing(userId: string, conversationId: string | null, at: Date) {
    for (const [cid, rows] of this.members) {
      const row = rows.get(userId)
      if (row) row.viewingAt = cid === conversationId ? at : null
    }
    if (conversationId && !this.rows(conversationId).has(userId)) {
      this.rows(conversationId).set(userId, { lastReadAt: null, viewingAt: at })
    }
  }
  async viewersSince(id: string, since: Date) {
    return [...this.rows(id)].filter(([, r]) => r.viewingAt && r.viewingAt >= since).map(([u]) => u)
  }
  async insertMessage(m: Message) {
    this.messages.set(m.id, { ...m })
  }
  async insertCallLine(m: Message & { call: CallSummary }) {
    if ([...this.messages.values()].some((x) => x.call?.callId === m.call.callId)) return false
    this.messages.set(m.id, { ...m })
    return true
  }
  async getMessage(id: string) {
    return this.messages.get(id) ?? null
  }
  async getMessages(ids: string[]) {
    return ids.flatMap((id) => {
      const m = this.messages.get(id)
      return m ? [m] : []
    })
  }
  async setMentions(messageId: string, userIds: string[]) {
    this.mentions.set(messageId, [...new Set(userIds)])
  }
  async mentionsOf(userId: string, limit: number) {
    return [...this.mentions]
      .filter(([, ids]) => ids.includes(userId))
      .flatMap(([id]) => {
        const m = this.messages.get(id)
        return m && !m.deletedAt ? [m] : []
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
      .slice(0, limit)
  }
  async updateMessage(id: string, patch: Partial<Pick<Message, 'body' | 'editedAt' | 'deletedAt'>>) {
    const m = this.messages.get(id)
    if (m) Object.assign(m, patch)
    if (patch.body !== undefined) {
      this.embeddings.delete(id)
      if (m) m.voiceSummary = null
    }
  }
  async setVoiceSummary(id: string, body: string, summary: string) {
    const m = this.messages.get(id)
    if (!m || m.deletedAt || m.body !== body) return false
    m.voiceSummary = summary
    return true
  }
  private searchable(id: string) {
    return this.ordered(id).filter((m) => !m.deletedAt && m.body !== '').reverse()
  }
  /** Test double for Postgres full-text: every query word appears as a word of the body. */
  async keywordSearch(id: string, query: string, limit: number) {
    const words = (t: string) => t.toLowerCase().split(/\W+/).filter(Boolean)
    const q = words(query)
    return this.searchable(id)
      .filter((m) => q.length > 0 && q.every((w) => words(m.body).includes(w)))
      .slice(0, limit)
  }
  async semanticSearch(id: string, embedding: number[], maxDistance: number, limit: number) {
    const cosine = (a: number[], b: number[]) => {
      const dot = a.reduce((s, x, i) => s + x * b[i]!, 0)
      const n = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0))
      return 1 - dot / (n(a) * n(b))
    }
    return this.searchable(id)
      .flatMap((m) => {
        const e = this.embeddings.get(m.id)
        return e ? [{ m, d: cosine(e, embedding) }] : []
      })
      .filter((x) => x.d <= maxDistance)
      .sort((a, b) => a.d - b.d)
      .slice(0, limit)
      .map((x) => x.m)
  }
  async unembedded(id: string, limit: number) {
    return this.searchable(id)
      .filter((m) => !this.embeddings.has(m.id))
      .slice(0, limit)
  }
  async setEmbeddings(rows: { messageId: string; embedding: number[] }[]) {
    for (const r of rows) this.embeddings.set(r.messageId, r.embedding)
  }
  private ordered(id: string) {
    return [...this.messages.values()]
      .filter((m) => m.conversationId === id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
  }
  async listMessagesBefore(id: string, before: Message | null, limit: number) {
    const all = this.ordered(id).filter((m) => m.parentId === null)
    const older = before
      ? all.filter(
          (m) =>
            m.createdAt < before.createdAt ||
            (m.createdAt.getTime() === before.createdAt.getTime() && m.id < before.id),
        )
      : all
    return older.reverse().slice(0, limit)
  }
  async listReplies(parentId: string) {
    return [...this.messages.values()]
      .filter((m) => m.parentId === parentId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
  }
  async threadStats(parentIds: string[]) {
    const out = new Map<string, ThreadStats>()
    for (const id of parentIds) {
      const live = (await this.listReplies(id)).filter((m) => !m.deletedAt)
      if (live.length === 0) continue
      const replierIds = [...new Set([...live].reverse().map((m) => m.authorId))].slice(0, THREAD_REPLIERS)
      out.set(id, { replyCount: live.length, lastReplyAt: live.at(-1)!.createdAt, replierIds })
    }
    return out
  }
  async threadParticipants(parentId: string) {
    const parent = this.messages.get(parentId)
    const ids = [...(parent ? [parent.authorId] : []), ...(await this.listReplies(parentId)).map((m) => m.authorId)]
    return [...new Set(ids)]
  }
  async countUnread(id: string, userId: string, since: Date | null) {
    const mine = (parentId: string) =>
      this.messages.get(parentId)?.authorId === userId ||
      [...this.messages.values()].some((r) => r.parentId === parentId && r.authorId === userId)
    return this.ordered(id).filter(
      (m) =>
        m.authorId !== userId &&
        !m.deletedAt &&
        (since === null || m.createdAt > since) &&
        (m.parentId === null || mine(m.parentId)),
    ).length
  }
  async toggleReaction(messageId: string, userId: string, emoji: string, at: Date) {
    const i = this.reactions.findIndex((r) => r.messageId === messageId && r.userId === userId && r.emoji === emoji)
    if (i >= 0) {
      this.reactions.splice(i, 1)
      return false
    }
    this.reactions.push({ messageId, userId, emoji, createdAt: at })
    return true
  }
  async reactionsFor(messageIds: string[]) {
    const ids = new Set(messageIds)
    return this.reactions.filter((r) => ids.has(r.messageId))
  }
  async insertAttachments(rows: Attachment[]) {
    this.attachments.push(...rows.map((r) => ({ ...r })))
  }
  async attachmentsFor(messageIds: string[]) {
    const ids = new Set(messageIds)
    return this.attachments.filter((a) => ids.has(a.messageId)).sort((a, b) => a.position - b.position)
  }
  async driveFolder(scope: string) {
    return this.folders.get(scope) ?? null
  }
  async claimDriveFolder(scope: string, folderId: string) {
    if (!this.folders.has(scope)) this.folders.set(scope, folderId)
    return this.folders.get(scope)!
  }
  async appendEvent(e: NewEvent) {
    const id = this.events.length + 1
    this.events.push({ ...e, id, createdAt: new Date() })
    this.onEvent?.(id)
    return id
  }
  async getEvent(id: number) {
    return this.events.find((e) => e.id === id) ?? null
  }
  async eventsAfter(id: number, limit: number) {
    return this.events.filter((e) => e.id > id).slice(0, limit)
  }
  async latestEventId() {
    return this.events.length
  }
}

export class MemoryDirectory implements Directory {
  constructor(
    public people: Person[] = [],
    public roles = new Map<string, 'owner' | 'admin' | 'member'>(),
    /** Removed members' kept names, labelled (Contribute 81f2b4a7). */
    public former = new Map<string, string>(),
  ) {}
  async listPeople() {
    return this.people
  }
  async formerNames() {
    return this.former
  }
  /** The core's English label (the live directory gives the request's language). */
  formerLabel() {
    return 'Former member'
  }
  async role(userId: string) {
    return this.roles.get(userId) ?? null
  }
}
