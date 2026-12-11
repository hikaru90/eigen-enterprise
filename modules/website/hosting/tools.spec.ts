import { describe, expect, it } from 'vitest'
import { bindTestHost, TestToolError as KernelError } from 'eigen-sdk/official/test-kernel'

// toolError throws the test kernel's TestToolError (named KernelError, carrying the code).
bindTestHost()
import type { ToolContext } from 'eigen-sdk/official'
import { FakeEeUnavailableError, fakeServerDeps, transportEe, type EeTransport } from '../apps/testing'
import { websiteManifest } from '../manifest'
import { SUBSTRATE_TOOL_NAMES } from './manifest'
import { createSubstrateTools } from './tools'

const human: ToolContext = { principal: { id: 'u1', kind: 'human', roles: ['admin'] }, requestId: 'r1' }
const agent: ToolContext = { principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] }, requestId: 'r2' }

function recordingTransport(answer: { status: number; data: unknown } = { status: 200, data: { rev: 'abc', reconcileError: null } }) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = []
  const transport: EeTransport = async (method, path, body) => {
    calls.push({ method, path, body })
    return answer
  }
  return { calls, transport }
}

function tools(transport: EeTransport) {
  return new Map(createSubstrateTools({ client: transportEe(transport) as never, ...fakeServerDeps() }).map((t) => [t.name, t]))
}

describe('substrate module', () => {
  it('builds exactly the manifest tools', () => {
    const { transport } = recordingTransport()
    expect([...tools(transport).keys()].sort()).toEqual([...SUBSTRATE_TOOL_NAMES].sort())
    // Hosting folded into the website module (platform step 1); names unchanged.
    expect(websiteManifest.tools).toEqual(expect.arrayContaining([...SUBSTRATE_TOOL_NAMES]))
    for (const t of tools(transport).values()) expect(t.module).toBe('website')
  })

  it('status reports managed:false explicitly when not running under ee', async () => {
    const t = tools(async () => {
      throw new FakeEeUnavailableError('ENOENT')
    })
    const out = (await t.get('substrate.status')!.handler(agent, {})) as { managed: boolean; reason: string }
    expect(out.managed).toBe(false)
    expect(out.reason).toMatch(/not running under ee/)
  })

  it('backup_status is a read the agent may call: it reaches GET /v1/backups and never mutates', async () => {
    const { calls, transport } = recordingTransport({ status: 200, data: { configured: true, health: { state: 'ok', lastSuccessAt: 't' }, runs: [] } })
    const tool = tools(transport).get('substrate.backup_status')!
    expect(tool.auditClass).toBe('read')
    const out = (await tool.handler(agent, {})) as { managed: boolean; health: { state: string } }
    expect(out).toMatchObject({ managed: true, health: { state: 'ok' } })
    expect(calls).toEqual([{ method: 'GET', path: '/v1/backups', body: undefined }])
  })

  it('health shows the pools, the newest watchdog restarts and the live slots; admin only, a read', async () => {
    const calls: string[] = []
    const transport: EeTransport = async (method, path) => {
      calls.push(`${method} ${path}`)
      if (path === '/v1/status') {
        return {
          status: 200,
          data: {
            lastReconcileError: null,
            workloads: [
              { name: 'os', live: { release: 'r2', slot: 'a' }, lastError: null },
              { name: 'shop', live: null, lastError: 'health gate failed' },
            ],
            events: [],
          },
        }
      }
      if (path === '/v1/events?workload=os') {
        return {
          status: 200,
          data: {
            workload: 'os',
            events: [
              { id: 'e1', time: '2026-12-04T10:00:00Z', type: 'workload.watchdog_restarted', workload: 'os', message: 'restarted ee-os-a.service: …', data: {} },
              { id: 'e2', time: '2026-12-04T10:01:00Z', type: 'workload.deployed', workload: 'os', message: 'deployed', data: {} },
              { id: 'e3', time: '2026-12-04T11:00:00Z', type: 'workload.watchdog_restarted', workload: 'os', message: 'restarted ee-os-b.service: …', data: {} },
            ],
          },
        }
      }
      return { status: 200, data: { workload: 'shop', events: [] } }
    }
    const t = new Map(
      createSubstrateTools({
        client: transportEe(transport) as never,
        ...fakeServerDeps(),
        pools: async () => [
          { pool: 'request', size: 10, inUse: 4, waiting: 1 },
          { pool: 'background', size: 10, inUse: 2, waiting: 0 },
        ],
      }).map((x) => [x.name, x]),
    )
    const tool = t.get('substrate.health')!
    expect(tool.auditClass).toBe('read')
    expect(tool.permission.roles).toEqual(['admin'])
    expect(await tool.handler(human, {})).toEqual({
      pools: [
        { pool: 'request', inUse: 4, max: 10, waiting: 1 },
        { pool: 'background', inUse: 2, max: 10, waiting: 0 },
      ],
      managed: true,
      lastReconcileError: null,
      slots: [
        { workload: 'os', live: { release: 'r2', slot: 'a' }, lastError: null },
        { workload: 'shop', live: null, lastError: 'health gate failed' },
      ],
      watchdog: [
        { time: '2026-12-04T11:00:00Z', type: 'workload.watchdog_restarted', workload: 'os', message: 'restarted ee-os-b.service: …' },
        { time: '2026-12-04T10:00:00Z', type: 'workload.watchdog_restarted', workload: 'os', message: 'restarted ee-os-a.service: …' },
      ],
    })
    expect(calls.every((c) => c.startsWith('GET '))).toBe(true)
  })

  it('health off ee: the pools, and managed:false for the rest', async () => {
    const t = new Map(
      createSubstrateTools({
        client: transportEe(async () => {
          throw new FakeEeUnavailableError('ENOENT')
        }) as never,
        ...fakeServerDeps(),
        pools: async () => [{ pool: 'request', size: 10, inUse: 0, waiting: 0 }],
      }).map((x) => [x.name, x]),
    )
    expect(await t.get('substrate.health')!.handler(human, {})).toMatchObject({ pools: [{ pool: 'request', inUse: 0, max: 10, waiting: 0 }], managed: false })
  })

  it('a human adds a domain; the commit is authored by that human', async () => {
    const { calls, transport } = recordingTransport()
    await tools(transport).get('substrate.domain_add')!.handler(human, { host: 'Kindred.Digital', role: 'public' })
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/v1/domains',
      body: { host: 'kindred.digital', role: 'public', workload: 'os', author: 'human:u1' },
    })
  })

  it.each(['substrate.domain_add', 'substrate.domain_remove', 'substrate.app_remove', 'substrate.secret_set'])(
    '%s is human-only (D11): the agent is refused before ee is called',
    async (name) => {
      const { calls, transport } = recordingTransport()
      const input = { host: 'a.example.com', role: 'app', workload: 'x1', name: 'x1', value: 'v' }
      const fixed = name === 'substrate.secret_set' ? { workload: 'x1', name: 'API_KEY', value: 'v' } : input
      await expect(tools(transport).get(name)!.handler(agent, fixed)).rejects.toBeInstanceOf(KernelError)
      expect(calls).toEqual([])
    },
  )

  it('surfaces ee errors loudly', async () => {
    const { transport } = recordingTransport({ status: 400, data: { detail: 'only eigenEnterprise (os) has a console host' } })
    await expect(
      tools(transport).get('substrate.domain_add')!.handler(human, { host: 'x.example.com', role: 'console', workload: 'app1' }),
    ).rejects.toThrow(/console host/)
  })

  it('never echoes a secret value back', async () => {
    const { transport } = recordingTransport({ status: 200, data: { ok: true, reconcileError: null } })
    const out = await tools(transport).get('substrate.secret_set')!.handler(human, { workload: 'app1', name: 'API_KEY', value: 'super-secret' })
    expect(JSON.stringify(out)).not.toContain('super-secret')
  })
})
