import { describe, expect, it } from 'vitest'
import { KernelRegistry } from './registry'
import { createSecretTools, KERNEL_SECRET_TOOL_NAMES, type SecretsPort } from './secret-tools'
import type { ToolContext } from './types'

const person: ToolContext = { principal: { id: 'u1', kind: 'human', roles: ['member'] }, requestId: 'r1' }
const agent: ToolContext = { principal: { id: 'orchestrator', kind: 'agent', roles: ['agent', 'member'] }, requestId: 'r2' }
const REF = 'secret://password-0123456789ab'

function setup() {
  const calls: unknown[] = []
  const port: SecretsPort = {
    list: async (userId) => {
      calls.push(['list', userId])
      return [{ id: '0123456789ab', kind: 'password', label: 'Shop', createdAt: new Date('2026-12-30T10:00:00Z'), lastUsedAt: null }]
    },
    add: async (input) => {
      calls.push(['add', input])
      return REF
    },
    remove: async (userId, id) => {
      calls.push(['remove', userId, id])
      return true
    },
  }
  const by = Object.fromEntries(createSecretTools({ port }).map((t) => [t.name, t]))
  return { calls, by }
}

describe('settings.secret*', () => {
  it('list, add and delete the person’s own; no answer holds a value', async () => {
    const { by, calls } = setup()
    expect(Object.keys(by)).toEqual([...KERNEL_SECRET_TOOL_NAMES])
    expect(await by['settings.secrets_list']!.handler(person, {})).toEqual({
      secrets: [{ ref: REF, kind: 'password', label: 'Shop', createdAt: '2026-12-30T10:00:00.000Z', lastUsedAt: null }],
    })
    expect(await by['settings.secret_add']!.handler(person, { label: 'Shop', secret: 'abc123xyz' })).toEqual({ ref: REF })
    expect(await by['settings.secret_delete']!.handler(person, { ref: REF })).toEqual({ deleted: true })
    expect(calls.slice(1)).toEqual([['add', { userId: 'u1', label: 'Shop', value: 'abc123xyz' }], ['remove', 'u1', '0123456789ab']])
  })

  it('an agent neither adds nor deletes', async () => {
    const { by, calls } = setup()
    await expect(by['settings.secret_add']!.handler(agent, { label: 'Shop', secret: 'abc123xyz' })).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(by['settings.secret_delete']!.handler(agent, { ref: REF })).rejects.toMatchObject({ code: 'permission_denied' })
    expect(calls).toEqual([])
  })
})

describe('the registry fills kept secrets in', () => {
  it('the tool gets the value; its result and its error get the reference', async () => {
    const got: unknown[] = []
    const registry = new KernelRegistry({
      secretRefs: async (_tool, input) => ({
        input: { password: (input as { password: string }).password.replace(REF, 'abc123xyz') },
        concealText: (t) => t.replaceAll('abc123xyz', REF),
        conceal: (v) => JSON.parse(JSON.stringify(v).replaceAll('abc123xyz', REF)),
      }),
    })
    const { z } = await import('zod')
    const tool = (name: string, handler: (input: { password: string }) => unknown) => ({
      name,
      module: 'kernel',
      summary: name,
      auditClass: 'read' as const,
      inputSchema: z.object({ password: z.string() }),
      permission: { roles: ['member'] },
      handler: async (_ctx: ToolContext, input: unknown) => handler(input as { password: string }),
    })
    registry.register(tool('x.echo', (input) => (got.push(input), { said: input.password })))
    registry.register(tool('x.fail', (input) => { throw new Error(`refused ${input.password}`) }))
    expect(await registry.execute('x.echo', { password: REF }, person)).toEqual({ said: REF })
    expect(got).toEqual([{ password: 'abc123xyz' }])
    await expect(registry.execute('x.fail', { password: REF }, person)).rejects.toThrow(`refused ${REF}`)
  })
})
