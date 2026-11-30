import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearPorts, portAccess, providePort } from '$lib/module-host/ports'
import type { OfficialModuleContext } from '$lib/module-host/context'
import type { DriveSourceWriterPort } from '$lib/ports/drive'
import { FakeDrivePort } from './testing'

const pluginOnMock = vi.hoisted(() => vi.fn(async () => false))
vi.mock('$lib/server/plugins/background', () => ({ pluginOn: pluginOnMock }))

const official = (await import('./official')).default
const { reposService, runReposTick, REPOS_TICK_MS } = await import('./live')

/** A module context over an activation set (§11): ports resolve at call time against it. */
function context(on: Set<string>): OfficialModuleContext {
  const activations = { get: async (id: string) => on.has(id) }
  return { ports: portAccess(activations), activations } as unknown as OfficialModuleContext
}

afterEach(() => {
  official.stop()
  clearPorts()
  vi.useRealTimers()
})

describe('repos as an official module (plan/phase-module-releases.md §10, §11)', () => {
  it('provides exactly repos.connected (release.json lists the same)', async () => {
    const ports = await official.ports(context(new Set(['repos', 'drive'])))
    expect(Object.keys(ports)).toEqual(['repos.connected'])
  })

  it('reaches Drive only through port drive.source-writer, looked up at call time', async () => {
    const on = new Set(['repos'])
    const ctx = context(on)
    official.tools(ctx)
    await expect(reposService()).rejects.toMatchObject({ code: 'port_unavailable' })

    const drive: DriveSourceWriterPort = Object.assign(new FakeDrivePort(), {
      scratchDir: (name: string) => `/drive-storage/${name}`,
    })
    providePort('drive.source-writer', drive, 'drive')
    // Drive switched off: still unavailable, loudly.
    await expect(reposService()).rejects.toMatchObject({ code: 'port_unavailable' })
    on.add('drive')
    await expect(reposService()).resolves.toMatchObject({ tick: expect.any(Function) })
  })

  it('start() runs the sync every 60 s while the module is on; stop() ends it', async () => {
    vi.useFakeTimers()
    official.start(context(new Set(['repos'])))
    expect(REPOS_TICK_MS).toBe(60_000)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(pluginOnMock).toHaveBeenCalledWith('repos', 'GitHub repo sync')
    official.stop()
    pluginOnMock.mockClear()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(pluginOnMock).not.toHaveBeenCalled()
  })

  it('a switched-off module skips the tick (pluginOn decides, logs the skip)', async () => {
    pluginOnMock.mockResolvedValueOnce(false)
    await runReposTick()
    expect(pluginOnMock).toHaveBeenCalled()
  })
})
