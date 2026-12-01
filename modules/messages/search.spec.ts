import { describe, expect, it } from 'vitest'
import { createChannel, deleteMessage, editMessage, openDm, postMessage } from './service'
import { searchMessages, SEARCH_BACKFILL_LIMIT } from './search'
import { fixture } from './test-fixtures'
import type { SearchPort } from './service'

/**
 * A stand-in embedder: each text maps to a fixed vector by which topic word it carries
 * (the fixture's lookup table, not a meaning heuristic in product code).
 */
function fakeEmbedder(topics: Record<string, number[]>, fallback = [0, 0, 1]) {
  const calls: { userId: string; texts: string[] }[] = []
  const port: SearchPort = {
    async embed(userId, texts) {
      calls.push({ userId, texts })
      return texts.map((t) => Object.entries(topics).find(([w]) => t.toLowerCase().includes(w))?.[1] ?? fallback)
    },
  }
  return { port, calls }
}

describe('searchMessages', () => {
  it('finds keyword hits and semantic hits in one DM, marking how each matched', async () => {
    const f = fixture()
    const { port } = fakeEmbedder({ invoice: [1, 0, 0], billing: [0.95, 0.05, 0], lunch: [0, 1, 0] })
    f.deps.search = port
    const dm = await openDm(f.deps, 'bea', ['carl'])
    const a = await postMessage(f.deps, 'bea', dm.id, 'the invoice for Acme is late')
    const b = await postMessage(f.deps, 'carl', dm.id, 'billing will chase them')
    await postMessage(f.deps, 'carl', dm.id, 'lunch at noon?')

    const r = await searchMessages(f.deps, 'bea', dm.id, 'invoice')
    expect(r.hits.map((h) => [h.message.id, h.match])).toEqual([
      [a.message.id, 'both'],
      [b.message.id, 'semantic'],
    ])
    expect(r.partial).toBe(false)
  })

  it('keeps others out: a non-member cannot search a DM or a private channel', async () => {
    const f = fixture()
    f.deps.search = fakeEmbedder({}).port
    const dm = await openDm(f.deps, 'bea', ['carl'])
    const lead = await createChannel(f.deps, 'owner', { name: 'lead', private: true, userIds: ['carl'] })
    await expect(searchMessages(f.deps, 'owner', dm.id, 'x')).rejects.toMatchObject({ code: 'not_found' })
    await expect(searchMessages(f.deps, 'bea', lead.id, 'x')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('never returns deleted messages and re-embeds an edited one', async () => {
    const f = fixture()
    const e = fakeEmbedder({ invoice: [1, 0, 0], lunch: [0, 1, 0] })
    f.deps.search = e.port
    const general = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const gone = await postMessage(f.deps, 'bea', general.id, 'invoice draft')
    const edited = await postMessage(f.deps, 'bea', general.id, 'lunch plans')
    await searchMessages(f.deps, 'bea', general.id, 'invoice')
    await deleteMessage(f.deps, 'bea', gone.message.id)
    await editMessage(f.deps, 'bea', edited.message.id, 'invoice sent')
    const r = await searchMessages(f.deps, 'bea', general.id, 'invoice')
    expect(r.hits.map((h) => h.message.id)).toEqual([edited.message.id])
    expect(e.calls.at(-1)!.texts).toEqual(['invoice'])
    expect(e.calls.some((c) => c.texts.includes('invoice sent'))).toBe(true)
  })

  it('finds thread replies too (the hit carries its parent for the jump)', async () => {
    const f = fixture()
    f.deps.search = fakeEmbedder({ contract: [1, 0, 0] }).port
    const general = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const parent = await postMessage(f.deps, 'bea', general.id, 'kickoff')
    const reply = await postMessage(f.deps, 'carl', general.id, 'the contract is signed', { parentId: parent.message.id })
    const r = await searchMessages(f.deps, 'bea', general.id, 'contract')
    expect(r.hits.map((h) => [h.message.id, h.message.parentId])).toEqual([[reply.message.id, parent.message.id]])
  })

  it('embeds lazily in bounded batches and says when the index is still partial', async () => {
    const f = fixture()
    const e = fakeEmbedder({})
    f.deps.search = e.port
    const general = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    for (let i = 0; i < SEARCH_BACKFILL_LIMIT + 3; i++) await postMessage(f.deps, 'bea', general.id, `note ${i}`)
    const first = await searchMessages(f.deps, 'bea', general.id, 'note')
    expect(first.partial).toBe(true)
    const second = await searchMessages(f.deps, 'bea', general.id, 'note')
    expect(second.partial).toBe(false)
  })

  it('refuses an empty query and fails loud without an embedder', async () => {
    const f = fixture()
    const dm = await openDm(f.deps, 'bea', ['carl'])
    await expect(searchMessages(f.deps, 'bea', dm.id, '  ')).rejects.toMatchObject({ code: 'invalid' })
    await expect(searchMessages(f.deps, 'bea', dm.id, 'x')).rejects.toThrow(/search is not wired/)
  })
})
