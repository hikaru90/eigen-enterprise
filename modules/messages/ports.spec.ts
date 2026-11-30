import { describe, expect, it } from 'vitest'
import { callContextsFromMessages, callLogToMessages, messagesChat } from './ports'
import { createChannel, listMessages, openDm, postMessage } from './service'
import { fixture as messagesFixture } from './test-fixtures'

describe('Calls and Messages: who may be in a DM/channel call is the Messages answer', () => {
  it('a DM: its people; a stranger gets nothing (fail closed)', async () => {
    const m = messagesFixture()
    const port = callContextsFromMessages(async () => m.deps)
    const dm = await openDm(m.deps, 'bea', ['carl'])
    expect(await port.open('bea', 'dm', dm.id)).toEqual({
      title: 'Bea Member, Carl Member',
      memberIds: ['bea', 'carl'],
    })
    expect(await port.open('owner', 'dm', dm.id)).toBeNull() // owners never see others' DMs
    expect(await port.isMember('carl', 'dm', dm.id)).toBe(true)
    expect(await port.isMember('owner', 'dm', dm.id)).toBe(false)
    expect(await port.open('bea', 'channel', dm.id)).toBeNull() // the kind must match
    expect(await port.open('bea', 'dm', 'not-a-uuid')).toBeNull()
  })

  it('a private channel: its readers; outsiders get nothing', async () => {
    const m = messagesFixture()
    const port = callContextsFromMessages(async () => m.deps)
    const ch = await createChannel(m.deps, 'owner', {
      name: 'leads',
      private: true,
      userIds: ['carl'],
    })
    const ctx = await port.open('carl', 'channel', ch.id)
    expect(ctx?.title).toBe('#leads')
    expect(ctx?.memberIds.sort()).toEqual(['carl', 'owner'])
    expect(await port.open('bea', 'channel', ch.id)).toBeNull()
    expect(await port.isMember('bea', 'channel', ch.id)).toBe(false)
  })

  it('a call that is over becomes one call line in its conversation (structured, once per call)', async () => {
    const m = messagesFixture()
    const log = callLogToMessages(async () => m.deps)
    const dm = await openDm(m.deps, 'bea', ['carl'])
    const ended = {
      callId: '22222222-2222-4222-8222-222222222222',
      contextKind: 'dm' as const,
      contextId: dm.id,
      startedBy: 'bea',
      outcome: 'ended' as const,
      durationSeconds: 245,
      endedAt: new Date(),
    }
    await log.callEnded(ended)
    await log.callEnded(ended)
    const page = await listMessages(m.deps, 'carl', dm.id)
    expect(page.messages.map((x) => [x.authorId, x.body, x.call])).toEqual([
      ['bea', '', { callId: ended.callId, outcome: 'ended', durationSeconds: 245 }],
    ])
  })

})

describe('messages.chat', () => {
  it('reads under Messages access rules, and seeds the unread counter', async () => {
    const m = messagesFixture()
    const chat = messagesChat(async () => m.deps)
    const dm = await openDm(m.deps, 'bea', ['carl'])
    await postMessage(m.deps, 'bea', dm.id, 'hi @carl')
    const c = (await chat.getConversation(dm.id))!
    expect(await chat.canUse('carl', c)).toBe(true)
    expect(await chat.canUse('owner', c)).toBe(false)
    expect((await chat.listMessages('carl', dm.id)).messages.map((x) => x.body)).toEqual(['hi @carl'])
    expect((await chat.unreadSeed('carl')).byConversation[dm.id]).toBe(1)
  })

  it('usableAmong answers canUse for many conversations at once (channels in one access check)', async () => {
    const m = messagesFixture()
    const chat = messagesChat(async () => m.deps)
    const dm = await openDm(m.deps, 'bea', ['carl'])
    const open = await createChannel(m.deps, 'owner', { name: 'general' })
    const leads = await createChannel(m.deps, 'owner', { name: 'leads', private: true, userIds: ['carl'] })
    const all = await Promise.all([dm.id, open.id, leads.id].map(async (id) => (await chat.getConversation(id))!))
    for (const user of ['owner', 'bea', 'carl'])
      for (const level of ['view', 'edit'] as const) {
        const one = new Set<string>()
        for (const c of all) if (await chat.canUse(user, c, level)) one.add(c.id)
        expect(await chat.usableAmong(user, all, level), `${user} ${level}`).toEqual(one)
      }
    expect(await chat.usableAmong('bea', [], 'view')).toEqual(new Set())
  })
})
