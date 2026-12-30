import { describe, expect, it } from 'vitest'
import { KernelRegistry } from './registry'
import { SlugTakenError } from '$lib/server/secrets/vault'
import { createSecretTools, KERNEL_SECRET_TOOL_NAMES, type KeptSecret, type SecretsPort } from './secret-tools'
import type { ToolContext } from './types'

const person: ToolContext = { principal: { id: 'u1', kind: 'human', roles: ['member'] }, requestId: 'r1' }
const agent: ToolContext = { principal: { id: 'orchestrator', kind: 'agent', roles: ['agent', 'member'] }, requestId: 'r2' }
type Stored = Awaited<ReturnType<SecretsPort['list']>>[number]
const REF = 'secret://password-0123456789ab'

const row = (over: Partial<Stored>): Stored => ({
  id: '0123456789ab', userId: 'u1', kind: 'password', label: 'Shop', username: null, location: null, slug: null, description: null,
  sharedWith: [], createdAt: new Date('2026-12-30T10:00:00Z'), lastUsedAt: null, ...over,
})

function setup(rows: Stored[] = [row({})]) {
  const calls: unknown[] = []
  const port: SecretsPort = {
    list: async () => rows,
    people: async () => [
      { id: 'boss', name: 'Boss', admin: true },
      { id: 'u1', name: 'Onni', admin: false },
      { id: 'u2', name: 'Ada', admin: false },
    ],
    add: async (input) => {
      calls.push(['add', input])
      if (input.details.slug === 'taken') throw new SlugTakenError('taken')
      return REF
    },
    reveal: async (viewer) => (viewer === 'u2' ? null : 'abc123xyz'),
    update: async (...args) => (calls.push(['update', ...args]), args[0] !== 'u2'),
    share: async (...args) => (calls.push(['share', ...args]), true),
    remove: async (...args) => (calls.push(['remove', ...args]), true),
  }
  const tools = Object.fromEntries(createSecretTools({ port }).map((t) => [t.name, t]))
  const run = (name: string, ctx: ToolContext, input: unknown) => tools[name]!.handler(ctx, input)
  return { calls, tools, run }
}
const as = (id: string): ToolContext => ({ ...person, principal: { ...person.principal, id } })

describe('settings.secret*', () => {
  it('list says whose each entry is and why the viewer has it; no answer holds a value', async () => {
    const rows = [row({}), row({ id: 'ba9876543210', userId: 'u2', sharedWith: ['u1'] })]
    const { run, tools } = setup(rows)
    expect(Object.keys(tools)).toEqual([...KERNEL_SECRET_TOOL_NAMES])
    const access = async (id: string) => ((await run('settings.secrets_list', as(id), {})) as { secrets: KeptSecret[] }).secrets.map((s) => [s.access, s.owner?.name ?? null, s.sharedWith.map((p) => p.name)])
    expect(await access('u1')).toEqual([['own', null, []], ['shared', 'Ada', []]])
    expect(await access('boss')).toEqual([['admin', 'Onni', []], ['admin', 'Ada', ['Onni']]])
  })

  it('add: everything but the secret is optional; the short name has one spelling', async () => {
    const { run, calls } = setup()
    expect(await run('settings.secret_add', person, { secret: 'abc123xyz' })).toEqual({ ref: REF })
    await run('settings.secret_add', person, { secret: 'abc123xyz', slug: 'Gmail Onni', username: '', location: 'Gmail' })
    expect(calls).toEqual([
      ['add', { userId: 'u1', value: 'abc123xyz', details: {} }],
      ['add', { userId: 'u1', value: 'abc123xyz', details: { slug: 'gmail-onni', username: null, location: 'Gmail' } }],
    ])
    await expect(run('settings.secret_add', person, { secret: 'abc123xyz', slug: 'taken' })).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'slug_taken' } })
  })

  it('update changes only what is named; someone it is not theirs is told so', async () => {
    const { run, calls } = setup()
    await run('settings.secret_update', person, { ref: REF, username: 'onni@example.com', description: null })
    expect(calls).toEqual([['update', 'u1', '0123456789ab', { username: 'onni@example.com', description: null }]])
    await expect(run('settings.secret_update', as('u2'), { ref: REF, label: 'x' })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('shares with members, not with strangers; admins are not offered', async () => {
    const { run, calls } = setup()
    expect(await run('settings.secrets_people', person, {})).toEqual({ people: [{ id: 'u2', name: 'Ada' }] })
    await run('settings.secret_share', person, { ref: REF, share_with: ['u2'] })
    expect(calls).toEqual([['share', 'u1', '0123456789ab', { add: ['u2'], remove: [] }]])
    await expect(run('settings.secret_share', person, { ref: REF, share_with: ['nobody'] })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('shows a value to its owner or an admin, never to an agent or to whom it is only shared with', async () => {
    const { run } = setup()
    expect(await run('settings.secret_reveal', person, { ref: REF })).toEqual({ secret: 'abc123xyz' })
    await expect(run('settings.secret_reveal', as('u2'), { ref: REF })).rejects.toMatchObject({ code: 'invalid_input' })
    for (const principal of [agent.principal, { ...person.principal, via: 'brain', agentId: 'orchestrator' } as never, { id: 'cw', kind: 'coworker', roles: ['member'], agentId: 'cw' } as never]) {
      await expect(run('settings.secret_reveal', { principal, requestId: 'r3' }, { ref: REF })).rejects.toMatchObject({ code: 'permission_denied' })
    }
  })

  it('an agent neither adds, shares nor deletes', async () => {
    const { run, calls } = setup()
    for (const [name, input] of [['secret_add', { secret: 'abc123xyz' }], ['secret_share', { ref: REF, share_with: ['u2'] }], ['secret_delete', { ref: REF }]] as const) {
      await expect(run(`settings.${name}`, agent, input)).rejects.toMatchObject({ code: 'permission_denied' })
    }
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
