import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('$env/dynamic/private', () => ({ default: {}, env: {} }))

import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { clearPorts, portAccess, providePort } from '$lib/module-host/ports'
import type { ChatGatewayOwnerMessenger } from '$lib/ports/chat-gateway'
import type { AppDatabase } from '$lib/server/db/context'
import { kernelGatewaySessions } from '$lib/server/db/gateway.schema'
import { kernelApprovals, kernelEvents } from '$lib/server/db/kernel.schema'
import recap, { OWNER_MESSENGER_PORT } from './official'

/** Chainable drizzle fake resolving fixed rows per table (no real database). */
function fakeDb(tables: Map<unknown, unknown[]>): AppDatabase {
  const makeBuilder = () => {
    let table: unknown
    const builder = {
      from(t: unknown) {
        table = t
        return builder
      },
      where: () => builder,
      orderBy: () => builder,
      limit: () => builder,
      then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve(tables.get(table) ?? []).then(resolve),
    }
    return builder
  }
  return { select: () => makeBuilder() } as unknown as AppDatabase
}

const db = fakeDb(
  new Map<unknown, unknown[]>([
    [kernelEvents, []],
    [kernelApprovals, [{ pending: 0 }]],
    [kernelGatewaySessions, [{ externalChatId: '200', principalId: 'p-owner' }]],
  ]),
)
vi.mock('./live', () => ({ recapDb: () => db }))

const OWNER: ToolContext = {
  principal: { id: 'p-owner', kind: 'human', roles: ['owner'] },
  requestId: 'req-recap',
}

async function runNow() {
  const activations = new InMemoryActivationStore()
  await activations.set('recap', true)
  await activations.set('chat-gateway', true)
  const eventSink = new InMemoryEventSink()
  const ctx = { activations, eventSink, ports: portAccess(activations) }
  const tools = recap.tools(ctx as never) as ToolDescriptor[]
  const tool = tools.find((t) => t.name === 'recap.run_now')!
  return { run: () => tool.handler(OWNER, {}), eventSink, activations }
}

beforeEach(() => clearPorts())
afterEach(() => clearPorts())

describe('recap (official module) delivers through chat-gateway.owner-messenger, looked up at call time', () => {
  it('sends to the allowlisted owner chats through the port', async () => {
    const sends: Array<{ chatId: string; text: string }> = []
    const messenger: ChatGatewayOwnerMessenger = {
      allowlist: async () => [{ platform: 'telegram', externalUserId: 'u1', principalId: 'p-owner' }],
      sendText: async (chatId, text) => {
        sends.push({ chatId, text })
      },
    }
    const { run, eventSink } = await runNow()
    // Provided after the tools were built: the port is resolved on the run, not cached.
    providePort(OWNER_MESSENGER_PORT, messenger, 'chat-gateway')
    await expect(run()).resolves.toMatchObject({ deliveredChats: ['200'] })
    expect(sends.map((s) => s.chatId)).toEqual(['200'])
    expect(eventSink.events.some((e) => e.type === 'recap.completed')).toBe(true)
  })

  it('no chat gateway port: the run fails loud with port_unavailable', async () => {
    const { run } = await runNow()
    await expect(run()).rejects.toMatchObject({ code: 'port_unavailable' })
  })

  it('chat gateway switched off: port_unavailable with a sentence', async () => {
    const { run, activations } = await runNow()
    const unused: ChatGatewayOwnerMessenger = {
      allowlist: async () => [],
      sendText: async () => {},
    }
    providePort(OWNER_MESSENGER_PORT, unused, 'chat-gateway')
    await activations.set('chat-gateway', false)
    await expect(run()).rejects.toThrow(/module chat-gateway, which provides it, is switched off/)
  })

  it('a provider error (Telegram refused the send) fails the run loud', async () => {
    const failing: ChatGatewayOwnerMessenger = {
      allowlist: async () => [{ platform: 'telegram', externalUserId: 'u1', principalId: 'p-owner' }],
      sendText: async () => {
        throw new Error('telegram sendMessage failed: 403')
      },
    }
    const { run } = await runNow()
    providePort(OWNER_MESSENGER_PORT, failing, 'chat-gateway')
    await expect(run()).rejects.toThrow(/telegram sendMessage failed: 403/)
  })
})
