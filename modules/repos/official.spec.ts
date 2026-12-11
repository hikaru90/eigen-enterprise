import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DriveSourceWriterPort, ModuleGitHub, OfficialModuleContext } from 'eigen-sdk/official'
import { officialTestContext } from 'eigen-sdk/official/test-kernel'
import { FakeDrivePort } from './testing'

const official = (await import('./official')).default
const { reposService, runReposTick, REPOS_TICK_MS } = await import('./live')

/**
 * A module context over an activation set (§11) from the SDK test kernel: ports resolve at call
 * time against it (a provider switched off answers port_unavailable, as the host's ports do).
 * GitHub, keys and the company are the services the host injects; these tests never reach them.
 */
function context(on: Set<string>, ports: Record<string, unknown> = {}): OfficialModuleContext {
  const base = officialTestContext({ moduleId: 'repos', active: (id) => on.has(id) })
  const unused = (what: string) => () => {
    throw new Error(`this test gave no ${what}`)
  }
  const github: ModuleGitHub = { tokenClient: unused('github'), readTarGz: unused('github'), sweepTarballs: unused('github') }
  return {
    ...base,
    ports: {
      get: async <T,>(name: string): Promise<T> => {
        const [owner] = name.split('.')
        if (!(name in ports) || !on.has(owner!)) throw Object.assign(new Error(`Port ${name} is not available`), { name: 'KernelError', code: 'port_unavailable' })
        return ports[name] as T
      },
    },
    data: { ...base.data, db: unused('data.db') },
    ...({ github, keys: { legacyKey: unused('keys') }, company: { ownerId: unused('company'), outputLanguage: unused('company') } } as object),
  }
}

afterEach(() => {
  official.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('repos as an official module (plan/phase-module-releases.md §10, §11)', () => {
  it('provides exactly repos.connected (release.json lists the same)', async () => {
    const ports = await official.ports!(context(new Set(['repos', 'drive'])))
    expect(Object.keys(ports)).toEqual(['repos.connected'])
  })

  it('reaches Drive only through port drive.source-writer, looked up at call time', async () => {
    const on = new Set(['repos'])
    const provided: Record<string, unknown> = {}
    const ctx = context(on, provided)
    official.tools(ctx)
    await expect(reposService()).rejects.toMatchObject({ code: 'port_unavailable' })

    const drive: DriveSourceWriterPort = Object.assign(new FakeDrivePort(), {
      scratchDir: (name: string) => `/drive-storage/${name}`,
    })
    provided['drive.source-writer'] = drive
    // Drive switched off: still unavailable, loudly.
    await expect(reposService()).rejects.toMatchObject({ code: 'port_unavailable' })
    on.add('drive')
    await expect(reposService()).resolves.toMatchObject({ tick: expect.any(Function) })
  })

  it('start() runs the sync every 60 s while the module is on; stop() ends it', async () => {
    vi.useFakeTimers()
    const on = new Set<string>()
    const asked: string[] = []
    const ctx = context(on)
    const get = ctx.activations.get
    ctx.activations.get = async (id) => (asked.push(id), get(id))
    official.start!(ctx)
    expect(REPOS_TICK_MS).toBe(60_000)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked).toContain('repos')
    official.stop!()
    asked.length = 0
    await vi.advanceTimersByTimeAsync(120_000)
    expect(asked).toEqual([])
  })

  it('a switched-off module skips the tick and logs the skip (as the core did)', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    official.tools(context(new Set()))
    await runReposTick()
    expect(info).toHaveBeenCalledWith('[plugins] GitHub repos is switched off: skipped GitHub repo sync')
  })
})
