import { inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { user } from '$lib/server/db/auth.schema'
import { chatMessage, chatSession } from '$lib/server/db/brain.schema'
import { RELATED_MESSAGE_CHARS, RELATED_MESSAGES } from './conversation-search'

/** Search over a person's own chats on real Postgres (test DB, :5433), read under their RLS session. */
const hasDb = Boolean(process.env.DATABASE_URL)

describe.skipIf(!hasDb)('conversation search', () => {
  let db: typeof import('$lib/server/db')
  let search: typeof import('./conversation-search')
  let admin: import('$lib/server/db/context').AppDatabase
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`
  const mia = `convsearch_mia_${suffix}`
  const ben = `convsearch_ben_${suffix}`
  const chats: Record<string, string> = {}
  const ids: Record<string, string> = {}

  async function chat(name: string, userId: string) {
    const [row] = await admin.insert(chatSession).values({ userId, mode: 'default', title: '' }).returning({ id: chatSession.id })
    chats[name] = row!.id
  }
  async function add(key: string, chatName: string, userId: string, at: string, content: string, role: 'user' | 'assistant' = 'user', metadata?: Record<string, unknown>) {
    const [row] = await admin
      .insert(chatMessage)
      .values({ sessionId: chats[chatName]!, userId, role, content, createdAt: new Date(at), ...(metadata ? { metadata } : {}) })
      .returning({ id: chatMessage.id })
    ids[key] = row!.id
  }

  const find = (userId: string, input: Partial<import('./conversation-search').ConversationSearch>) =>
    db.withDbUser(userId, (scoped) =>
      search.searchConversations(scoped, userId, { timeZone: 'Europe/Berlin', order: 'relevance', limit: 10, offset: 0, ...input }),
    )
  const found = async (userId: string, query: string) => (await find(userId, { query })).hits.map((h) => h.id)

  beforeAll(async () => {
    db = await import('$lib/server/db')
    search = await import('./conversation-search')
    admin = db.createScopedDrizzle(db.appSql)
    await admin.insert(user).values([mia, ben].map((id) => ({ id, name: id, email: `${id}@example.test` })))
    await chat('old', mia)
    await chat('now', mia)
    await chat('ben', ben)
    await add('houses', 'old', mia, '2026-04-01T10:00:00Z', 'Wir haben zwei alte Häuser in Lübeck gekauft.')
    await add('reply', 'old', mia, '2026-04-01T10:01:00Z', 'Schön, ich merke mir das.', 'assistant')
    await add('dentist', 'old', mia, '2026-05-01T22:30:00Z', 'My dentist moved the appointments to Kiel.')
    await add('tool', 'old', mia, '2026-05-01T22:31:00Z', 'Lübeck tool line', 'assistant', { variant: 'tool_preview' })
    await add('replaced', 'old', mia, '2026-05-01T22:32:00Z', 'Lübeck typo', 'user', { supersededBy: crypto.randomUUID() })
    for (let i = 0; i < 12; i++) await add(`plan${i}`, 'old', mia, `2026-03-${String(i + 1).padStart(2, '0')}T09:00:00Z`, `Projekt Plan Nummer ${i}`)
    await add('rare', 'old', mia, '2026-02-01T09:00:00Z', 'Der Plan hängt am Statiker Petersen.')
    for (let i = 0; i < 9; i++) await add(`boat${i}`, 'old', mia, `2026-01-${String(i + 1).padStart(2, '0')}T09:00:00Z`, `${`Segelboot${i} Winterlager `.repeat(60)}`)
    await add('ben', 'ben', ben, '2026-04-02T10:00:00Z', 'Ich suche ein Haus in Lübeck, bitte nicht weitersagen.')
  }, 30_000)

  afterAll(async () => {
    await admin?.delete(user).where(inArray(user.id, [mia, ben]))
    await db?.closeAppDbPool()
  })

  it('any word matches, in any word form, in German and in English', async () => {
    expect(await found(mia, 'Haus Zahnarzt')).toEqual([ids.houses])
    expect(await found(mia, 'dentists appointment')).toEqual([ids.dentist])
    expect(await found(mia, 'quantenphysik')).toEqual([])
  })

  it('a rare word ranks above one the chats are full of', async () => {
    const hits = await find(mia, { query: 'Plan Petersen', limit: 3 })
    expect(hits.hits[0]!.id).toBe(ids.rare)
    expect(hits.total).toBe(13)
  })

  it('brings the neighbouring messages; tool lines and replaced messages are never found', async () => {
    const { hits, total } = await find(mia, { query: 'Lübeck' })
    expect(total).toBe(1)
    expect(hits[0]).toMatchObject({ id: ids.houses, sessionId: chats.old, after: { id: ids.reply, role: 'assistant' } })
  })

  it('a day range counts days in the person’s time zone, both ends included', async () => {
    const may = (from: string, to: string) => find(mia, { from, to, order: 'newest' }).then((r) => r.hits.map((h) => h.id))
    expect(await may('2026-05-02', '2026-05-02')).toEqual([ids.dentist])
    expect(await may('2026-05-01', '2026-05-01')).toEqual([])
  })

  it('a read for one person never finds, opens or is reminded of another person’s messages', async () => {
    expect(await found(mia, 'weitersagen')).toEqual([])
    expect(await found(ben, 'Lübeck')).toEqual([ids.ben])
    expect(await db.withDbUser(mia, (s) => search.messagesAround(s, mia, ids.ben!))).toBeNull()
    expect(await db.withDbUser(ben, (s) => search.relatedMessages(s, ben, { sessionId: 'x', text: 'dentist Petersen', exclude: [] }))).toEqual([])
    expect(await db.withDbUser(ben, (s) => search.recentChatLines(s, ben, chats.old!, 10))).toEqual([])
    // Row level security holds even when a query names somebody else.
    expect((await db.withDbUser(ben, (s) => search.searchConversations(s, mia, { query: 'Lübeck', timeZone: 'UTC', order: 'relevance', limit: 10, offset: 0 }))).hits).toEqual([])
  })

  it('everyone’s chats: found with whose they are, read around, and open for that read only', async () => {
    const seen = await db.withDbUser(mia, async (s) => ({
      all: await search.companyChats(s, (tx) => search.searchConversations(tx, null, { query: 'Lübeck', timeZone: 'UTC', order: 'newest', limit: 20, offset: 0 })),
      around: await search.companyChats(s, (tx) => search.messagesAround(tx, null, ids.ben!)),
      after: await s.select({ id: chatMessage.id }).from(chatMessage).where(inArray(chatMessage.userId, [ben])),
    }))
    expect(seen.all.hits.filter((h) => [mia, ben].includes(h.personId)).map((h) => [h.id, h.personId])).toEqual([[ids.ben, ben], [ids.houses, mia]])
    expect(seen.around).toMatchObject({ personId: ben, messages: [{ id: ids.ben }] })
    expect(seen.after).toEqual([])
  })

  it('reads around a message, oldest first', async () => {
    const around = await db.withDbUser(mia, (s) => search.messagesAround(s, mia, ids.houses!))
    expect(around!.sessionId).toBe(chats.old)
    const order = around!.messages.map((m) => m.id)
    expect(order.slice(order.indexOf(ids.houses!))).toEqual([ids.houses, ids.reply, ids.dentist])
  })

  it('related messages: a few, short, the person’s own, from other chats, none twice', async () => {
    const related = (sessionId: string, text: string, exclude: string[] = []) =>
      db.withDbUser(mia, (s) => search.relatedMessages(s, mia, { sessionId, text, exclude }))
    const boats = await related(chats.now!, Array.from({ length: 9 }, (_, i) => `Segelboot${i}`).join(' '))
    expect(boats).toHaveLength(RELATED_MESSAGES)
    for (const m of boats) {
      expect(m.role).toBe('user')
      expect(m.text.length).toBeLessThanOrEqual(RELATED_MESSAGE_CHARS)
      expect(m.shortened).toBe(true)
    }
    expect((await related(chats.now!, 'Wie geht es dem Haus?')).map((m) => m.id)).toEqual([ids.houses])
    expect(await related(chats.now!, 'Wie geht es dem Haus?', [ids.houses!])).toEqual([])
    // The same chat already has it; a word that is everywhere tells nothing.
    expect(await related(chats.old!, 'Wie geht es dem Haus?')).toEqual([])
    expect(await related(chats.now!, 'Plan')).toEqual([])
  })
})
