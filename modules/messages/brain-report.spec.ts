import { describe, expect, it } from 'vitest'
import { memoryIntake } from '$lib/server/brain/intake/test-intake'
import { parseBrainItemReport } from '$lib/server/brain/intake/types'
import type { Grant } from './access-port'
import { conversationAudience, MESSAGES_BRAIN_KINDS, messageRef, reconcileMessagesBrain } from './brain-report'
import { messagesManifest } from './manifest'
import { createChannel, deleteMessage, editMessage, openDm, postMessage } from './service'
import { addCoworker, fixture } from './test-fixtures'

function world() {
  const f = fixture()
  const intake = memoryIntake()
  const run = () =>
    reconcileMessagesBrain({
      store: f.store,
      directory: f.directory,
      channelGrants: async (ids) => ids.flatMap((id) => f.access.grants.get(`channel:${id}`) ?? []) as Grant[],
      groups: async () => f.access.groups,
      reconcile: intake.reconcile,
    })
  return { ...f, intake, run, item: (id: string) => intake.items.get(`messages/message/${id}`) }
}

/** Messages → brain (plan/phase-brain-wiki.md W1): one item per message, the conversation's audience. */
describe('messages → brain reports', () => {
  it('the manifest declares the kinds it reports', () => {
    expect(messagesManifest.brain).toEqual({ kinds: [...MESSAGES_BRAIN_KINDS] })
  })

  it('audience: public channel → company; private → its people and groups; DM → its members', () => {
    const groups = (g: string) => (g === 'ops' ? ['dora'] : [])
    expect(conversationAudience({ kind: 'channel', createdBy: 'a' }, [], [{ resourceType: 'channel', resourceId: 'c', subject: { kind: 'company' }, level: 'edit' }], groups)).toEqual({ kind: 'company' })
    expect(
      conversationAudience({ kind: 'channel', createdBy: 'a' }, [], [
        { resourceType: 'channel', resourceId: 'c', subject: { kind: 'user', userId: 'bea' }, level: 'manage' },
        { resourceType: 'channel', resourceId: 'c', subject: { kind: 'group', groupId: 'ops' }, level: 'edit' },
      ], groups),
    ).toEqual({ kind: 'members', userIds: ['bea', 'dora'] })
    expect(conversationAudience({ kind: 'channel', createdBy: 'a' }, [], [], groups)).toEqual({ kind: 'members', userIds: ['a'] })
    expect(conversationAudience({ kind: 'dm', createdBy: 'a' }, ['carl', 'a'], [], groups)).toEqual({ kind: 'members', userIds: ['a', 'carl'] })
  })

  it('reports posts with the author, edits as higher versions, deletes, and a channel made private', async () => {
    const w = world()
    const general = await createChannel(w.deps, 'owner', { name: 'general', private: false })
    const posted = await postMessage(w.deps, 'bea', general.id, 'Pricing is per seat.')
    const id = posted.message.id
    await w.run()
    const first = w.item(id)!
    expect(parseBrainItemReport({ op: 'upsert', item: first.item })).toBeTruthy()
    expect(first.item).toMatchObject({
      sourceModule: 'messages',
      sourceKind: 'message',
      sourceId: id,
      ownerUserId: 'bea',
      audience: { kind: 'company' },
      title: '#general',
      text: 'Bea Member: Pricing is per seat.',
      ref: messageRef({ id, conversationId: general.id, parentId: null }),
    })

    // Nothing new → nothing sent.
    const sent = w.intake.sent.length
    await w.run()
    expect(w.intake.sent.length).toBe(sent)

    await editMessage(w.deps, 'bea', id, 'Pricing is per seat, yearly.')
    await w.run()
    expect(w.item(id)!.version).toBeGreaterThan(first.version)
    expect(w.item(id)!.item!.text).toBe('Bea Member: Pricing is per seat, yearly.')

    // The channel is narrowed to two people (its grants change outside Messages) → members audience.
    w.access.grants.set(`channel:${general.id}`, [
      { resourceType: 'channel', resourceId: general.id, subject: { kind: 'user', userId: 'owner' }, level: 'manage' },
      { resourceType: 'channel', resourceId: general.id, subject: { kind: 'user', userId: 'bea' }, level: 'edit' },
    ])
    await w.run()
    expect(w.item(id)!.item!.audience).toEqual({ kind: 'members', userIds: ['bea', 'owner'] })

    await deleteMessage(w.deps, 'bea', id)
    await w.run()
    expect(w.item(id)!.deleted).toBe(true)
  })

  // Live, 2026-12-04: 78 messages failed the company graph, because their author (an AI co-worker or a
  // removed member) is no human member and the graph only links members to people entities.
  it('hints the author as a person only while the author is a human member', async () => {
    const w = world()
    addCoworker(w, { id: 'cw', slug: 'ada', name: 'Ada' })
    w.directory.people.find((p) => p.id === 'bea')!.kind = 'human'
    const general = await createChannel(w.deps, 'owner', { name: 'general', private: false })
    const human = await postMessage(w.deps, 'bea', general.id, 'Pricing is per seat.')
    const coworker = await postMessage(w.deps, 'cw', general.id, 'Noted.')
    const leaver = await postMessage(w.deps, 'carl', general.id, 'Bye.')
    w.directory.people.splice(w.directory.people.findIndex((p) => p.id === 'carl'), 1)
    await w.run()
    expect(w.item(human.message.id)!.item!.entityHints).toEqual({ userIds: ['bea'] })
    expect(w.item(coworker.message.id)!.item!.entityHints).toBeUndefined()
    expect(w.item(leaver.message.id)!.item!.entityHints).toBeUndefined()
  })

  it('a DM’s messages go to its members only', async () => {
    const w = world()
    const dm = await openDm(w.deps, 'bea', ['carl'])
    const { message } = await postMessage(w.deps, 'carl', dm.id, 'lunch?')
    await w.run()
    expect(w.item(message.id)!.item).toMatchObject({ audience: { kind: 'members', userIds: ['bea', 'carl'] }, title: 'Direct message', ownerUserId: 'carl' })
  })
})
