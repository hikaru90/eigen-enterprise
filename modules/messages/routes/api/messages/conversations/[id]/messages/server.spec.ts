import type { MessagesDeps } from '../../../../../../service'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createChannel, postMessage, uploadAttachments } from '../../../../../../service'
import { bindMessagesTestContext, depthFixture, fixture } from '../../../../../../test-fixtures'

/** POST /api/messages/conversations/:id/messages — quoted replies (Contribute 2a58bcc8). */

const live = vi.hoisted(() => ({ deps: null as MessagesDeps | null, pushed: [] as unknown[] }))
vi.mock('../../../../../../live', () => ({
  messagesDeps: async () => live.deps,
  pushNewMessage: (_d: unknown, _c: unknown, m: unknown) => void live.pushed.push(m),
}))

bindMessagesTestContext()
const { POST } = await import('./+server')

type Post = Parameters<typeof POST>[0]
const post = (userId: string, conversationId: string, body: unknown) =>
  POST({
    locals: { user: { id: userId } },
    params: { id: conversationId },
    request: new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) }),
  } as unknown as Post) as Promise<Response>

describe('POST messages with replyToId', () => {
  beforeEach(() => {
    live.pushed = []
  })

  it('posts a quoted reply and pushes it live with its quote', async () => {
    const f = fixture()
    live.deps = f.deps
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const { message: original } = await postMessage(f.deps, 'bea', ch.id, 'hello')
    const res = await post('carl', ch.id, { body: 'hi back', replyToId: original.id })
    expect(res.status).toBe(200)
    const { message } = (await res.json()) as { message: { replyTo: { id: string; snippet: string } } }
    expect(message.replyTo).toMatchObject({ id: original.id, snippet: 'hello' })
    expect(live.pushed).toHaveLength(1)
  })

  it('refuses a message of another conversation (404) and a non-string id (400)', async () => {
    const f = fixture()
    live.deps = f.deps
    const a = await createChannel(f.deps, 'owner', { name: 'a', private: false })
    const b = await createChannel(f.deps, 'owner', { name: 'b', private: false })
    const { message: inA } = await postMessage(f.deps, 'bea', a.id, 'elsewhere')
    expect((await post('bea', b.id, { body: 'x', replyToId: inA.id })).status).toBe(404)
    expect((await post('bea', b.id, { body: 'x', replyToId: 42 })).status).toBe(400)
    expect(live.pushed).toEqual([])
  })
})

describe('POST messages with voiceClips', () => {
  it('posts the transcript with its kept recording', async () => {
    const f = depthFixture()
    live.deps = f.deps
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const { uploaded } = await uploadAttachments(f.deps, 'bea', ch.id, [{ name: 'Voice message.webm', mime: 'audio/webm', bytes: new Uint8Array(8) }])
    const res = await post('bea', ch.id, { body: 'dictated', voiceClips: [{ fileId: uploaded[0].fileId, durationMs: 2500 }] })
    expect(res.status).toBe(200)
    const { message } = (await res.json()) as { message: { body: string; voice: Array<{ fileId: string; durationMs: number }> } }
    expect(message).toMatchObject({ body: 'dictated', voice: [{ fileId: uploaded[0].fileId, durationMs: 2500 }] })
  })

  it('refuses a malformed voiceClips list (400)', async () => {
    const f = depthFixture()
    live.deps = f.deps
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    expect((await post('bea', ch.id, { body: 'x', voiceClips: 'nope' })).status).toBe(400)
    expect((await post('bea', ch.id, { body: 'x', voiceClips: [{ fileId: 3, durationMs: 1 }] })).status).toBe(400)
    expect((await post('bea', ch.id, { body: 'x', voiceClips: [{ fileId: 'f' }] })).status).toBe(400)
  })
})

describe('POST messages with fileLinkId (Contribute 80e2808a)', () => {
  it('shares a Drive file as a link and names the members who cannot open it', async () => {
    const f = depthFixture()
    live.deps = f.deps
    const ch = await createChannel(f.deps, 'bea', { name: 'plans', private: true, userIds: ['carl'] })
    f.drive.folders.push({ id: 'bea-own', parentId: null, name: 'Bea', grants: [{ subject: { kind: 'user', userId: 'bea' }, level: 'manage' }] })
    f.drive.files.push({ id: 'f1', name: 'Plan.pdf', mime: 'application/pdf', size: 3, folderId: 'bea-own', ownerId: 'bea' })
    const res = await post('bea', ch.id, { body: '', fileLinkId: 'f1' })
    expect(res.status).toBe(200)
    const out = (await res.json()) as { message: { attachments: Array<{ link: boolean }> }; membersWithoutAccess: Array<{ id: string }> }
    expect(out.message.attachments).toMatchObject([{ link: true }])
    expect(out.membersWithoutAccess.map((m) => m.id)).toEqual(['carl'])
    expect((await post('bea', ch.id, { body: 'x', fileLinkId: 7 })).status).toBe(400)
  })
})
