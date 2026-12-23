import type postgres from 'postgres'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReleaseSource } from '$lib/server/ee/client'
import { OFFICIAL_MODULE_JSON } from '../../../contracts/official-module'
import {
  describeSource,
  downloadModuleRelease,
  listModuleReleaseVersions,
  type FetchLike,
  type ModuleReleaseSource,
} from './download'
import { inModuleLifecycle } from './lifecycle-queue'
import {
  createModuleLoader,
  readModuleJson,
  type ModuleDatabaseAccess,
  type ModuleLoader,
  type OfficialToolContext,
} from './loader'
import { readModuleRepos } from './module-repos'
import { isContractMigration, readModuleMigrations } from './migrations'
import { getLoadedModule, listLoadedModules } from './mount-table'
import {
  availableVersions,
  bootVersion,
  bundleDir,
  defaultDistRoot,
  officialModuleStore,
  defaultInstalledRoot,
  readDistribution,
  type OfficialModuleStore,
} from './store'
import { extractModuleTarball, verifyModuleRelease, type ReleaseKeys } from './verify'

/**
 * The official modules of the running app (plan/phase-module-releases.md §9): boot loads each
 * module's recorded version (else its DISTRIBUTION version, also when that is newer: bootVersion); install and rollback swap a version
 * in while the app runs and record it. One instance per process (startOfficialModules).
 *
 * A version is found under the core's modules-dist/ (the defaults this core shipped) or under the
 * installed root ($EE_STATE_DIR/official-modules). install of a version that is in neither
 * downloads it from the box's release source (download.ts), verifies it (verify.ts) and unpacks it
 * into the installed root first; a release that fails any check is never written there.
 *
 * install, rollback and loadAll each run as one module lifecycle operation (lifecycle-queue.ts):
 * they wait for every load/swap called before them, and what they read (the loaded version, the
 * recorded one) is what that left, so two of them fired together never interleave.
 */

export type ModuleReleaseStatus = {
  modules: {
    id: string
    loaded: { version: string; mounts: { prefix: string; kind: 'page' | 'api' }[] } | null
    recorded: {
      version: string
      previousVersion: string | null
      installedAt: string
      installedBy: string | null
    } | null
    distribution: string | null
    available: string[]
  }[]
}

export type OfficialModuleHost = {
  loader: ModuleLoader
  status(): Promise<ModuleReleaseStatus>
  install(
    id: string,
    version: string,
    by: string | null,
  ): Promise<{ id: string; version: string; previousVersion: string | null }>
  rollback(
    id: string,
    by: string | null,
  ): Promise<{ id: string; version: string; previousVersion: string }>
  /** The versions of `id` released at the box's release source, and the ones already on this server. */
  available(
    id: string,
  ): Promise<{ id: string; source: string; released: string[]; local: string[] }>
  /** Loads every module at boot; a module that fails is logged loudly and the others keep loading. */
  loadAll(): Promise<{ loaded: string[]; failed: { id: string; error: string }[] }>
}

export function createOfficialModuleHost(deps: {
  kernel: OfficialToolContext
  /** The app's owner connection (the version records). */
  sql: postgres.Sql
  /** Each module's own schema and role (src/lib/server/module-db.ts). */
  databases: ModuleDatabaseAccess
  root?: string
  /** Where downloaded releases are unpacked; default $EE_STATE_DIR/official-modules, null = none (install of a missing version refuses). */
  installedRoot?: string | null
  /** The box's release source (ee's settings.releaseSource); default asks ee over its socket. */
  releaseSource?: () => Promise<ReleaseSource | null>
  /**
   * Modules extracted into their own repos, id → `<owner>/ee-mod-<id>` (modules.lock.json); their
   * releases come from that repo, every other module's from the release source. Default reads the
   * lock the release shipped (module-repos.ts).
   */
  moduleRepos?: () => Map<string, string>
  fetch?: FetchLike
  /** The trusted release keys; default the ones embedded in ee/src/release-key.ts. */
  releaseKeys?: ReleaseKeys
  /** The core's node_modules, linked into the installed root; default <cwd>/node_modules. */
  coreNodeModules?: string
  log?: (line: string) => void
  logError?: (line: string, err?: unknown) => void
}): OfficialModuleHost {
  const root = deps.root ?? defaultDistRoot()
  const log = deps.log ?? console.info
  const logError = deps.logError ?? ((line, err) => console.error(line, err))
  const store: OfficialModuleStore = officialModuleStore(deps.sql)
  const loader = createModuleLoader({ kernel: deps.kernel, databases: deps.databases, log })

  const installedRoot =
    deps.installedRoot === undefined ? defaultInstalledRoot() : deps.installedRoot
  const coreNodeModules = deps.coreNodeModules ?? join(process.cwd(), 'node_modules')
  const releaseSource = deps.releaseSource ?? liveReleaseSource
  const moduleRepos = deps.moduleRepos ?? (() => readModuleRepos())

  const locate = (id: string, version: string): string | null => {
    for (const r of [root, installedRoot]) {
      if (!r) continue
      const dir = bundleDir(r, id, version)
      if (existsSync(join(dir, OFFICIAL_MODULE_JSON))) return dir
    }
    return null
  }
  const requireBundle = (id: string, version: string): string => {
    const dir = locate(id, version)
    if (!dir)
      throw new Error(
        `module ${id} ${version} has no bundle at ${bundleDir(root, id, version)}${installedRoot ? ` or ${bundleDir(installedRoot, id, version)}` : ''}`,
      )
    if (installedRoot && dir.startsWith(installedRoot))
      linkCoreNodeModules(installedRoot, coreNodeModules)
    return dir
  }

  const requireSource = async (what: string): Promise<ReleaseSource> => {
    let source: ReleaseSource | null
    try {
      source = await releaseSource()
    } catch (err) {
      throw new Error(
        `${what}: could not ask ee where this server's releases come from: ${(err as Error).message}`,
        { cause: err },
      )
    }
    if (!source)
      throw new Error(
        `${what}: this server does not know where its releases come from; run \`ee upgrade\` once on the server, then module releases work from here`,
      )
    return source
  }

  /**
   * Where module `id`'s releases are: its own repo when modules.lock.json pins it, else the box's
   * release source. The lock decides; nothing falls back from one to the other.
   */
  const sourceFor = async (id: string, what: string): Promise<ModuleReleaseSource> => {
    const repo = moduleRepos().get(id)
    return repo ? { kind: 'module-repo', repo } : requireSource(what)
  }

  /** Downloads, verifies and unpacks `id` `version` into the installed root; returns its dir. */
  const fetchRelease = async (id: string, version: string): Promise<string> => {
    const what = `module ${id} ${version} is not on this server and cannot be downloaded`
    if (!installedRoot)
      throw new Error(
        `${what}: this server does not run under ee ($EE_STATE_DIR is not set), so it has nowhere to install it`,
      )
    const source = await sourceFor(id, what)
    const files = await downloadModuleRelease({ source, id, version, fetch: deps.fetch })
    verifyModuleRelease({ id, version, ...files, keys: deps.releaseKeys })
    const final = bundleDir(installedRoot, id, version)
    mkdirSync(join(installedRoot, id), { recursive: true })
    const tmp = join(installedRoot, id, `.incoming-${version}-${randomBytes(6).toString('hex')}`)
    try {
      extractModuleTarball(files.tarball, tmp)
      const json = await readModuleJson(tmp)
      if (json.id !== id || json.version !== version)
        throw new Error(
          `the signed release of ${id} ${version} at ${describeSource(source)} holds module ${json.id} ${json.version}, not ${id} ${version}`,
        )
      if (existsSync(final)) rmSync(final, { recursive: true, force: true })
      renameSync(tmp, final)
    } catch (err) {
      rmSync(tmp, { recursive: true, force: true })
      throw err
    }
    log(
      `[modules] downloaded and verified ${id} ${version} from ${describeSource(source)} into ${final}`,
    )
    linkCoreNodeModules(installedRoot, coreNodeModules)
    return final
  }

  const localVersions = async (id: string): Promise<string[]> => {
    const all = new Set([
      ...(await availableVersions(root, id)),
      ...(installedRoot ? await availableVersions(installedRoot, id) : []),
    ])
    return [...all].sort((a, b) => {
      const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)]
      for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
      return 0
    })
  }

  return {
    loader,
    async available(id) {
      const source = await sourceFor(id, `the released versions of module ${id} cannot be listed`)
      return {
        id,
        source: describeSource(source),
        released: await listModuleReleaseVersions({ source, id, fetch: deps.fetch }),
        local: await localVersions(id),
      }
    },
    async status() {
      const dist = (await readDistribution(root)) ?? {}
      const records = await store.list()
      const onDisk: string[] = []
      for (const r of [root, installedRoot])
        if (r && existsSync(r))
          onDisk.push(
            ...(await readdir(r, { withFileTypes: true }))
              .filter((e) => e.isDirectory() && e.name !== 'node_modules')
              .map((e) => e.name),
          )
      const ids = new Set([
        ...Object.keys(dist),
        ...records.map((r) => r.id),
        ...listLoadedModules().map((m) => m.id),
        ...onDisk,
      ])
      const modules: ModuleReleaseStatus['modules'] = []
      for (const id of [...ids].sort()) {
        const m = getLoadedModule(id)
        const r = records.find((x) => x.id === id)
        modules.push({
          id,
          loaded: m
            ? {
                version: m.version,
                mounts: m.json.mounts.map((x) => ({ prefix: x.prefix, kind: x.kind })),
              }
            : null,
          recorded: r
            ? {
                version: r.version,
                previousVersion: r.previousVersion,
                installedAt: r.installedAt.toISOString(),
                installedBy: r.installedBy,
              }
            : null,
          distribution: dist[id] ?? null,
          available: await localVersions(id),
        })
      }
      return { modules }
    },
    install: (id, version, by) =>
      inModuleLifecycle(`install ${id} ${version}`, async () => {
        const dir = locate(id, version)
          ? requireBundle(id, version)
          : await fetchRelease(id, version)
        const before = getLoadedModule(id)?.version ?? (await store.get(id))?.version ?? null
        await loader.loadVersion(dir)
        const previousVersion =
          before === version ? ((await store.get(id))?.previousVersion ?? null) : before
        await store.record({ id, version, previousVersion, installedBy: by })
        return { id, version, previousVersion }
      }),
    rollback: (id, by) =>
      inModuleLifecycle(`rollback ${id}`, async () => {
        const rec = await store.get(id)
        const current = getLoadedModule(id)
        if (!rec?.previousVersion)
          throw new Error(
            `module ${id} has no recorded previous version to roll back to (install one first with kernel.module_release_install)`,
          )
        if (!current)
          throw new Error(`module ${id} is not loaded, so there is nothing to roll back`)
        if (current.version !== rec.version)
          throw new Error(
            `module ${id} runs ${current.version}, which came with eigenEnterprise after ${rec.version} was installed; there is no version to roll back to. Install the one you want with kernel.module_release_install`,
          )
        const target = rec.previousVersion
        const targetDir = requireBundle(id, target)
        const targetJson = await readModuleJson(targetDir)
        const newer = current.json.migrations.filter((t) => !targetJson.migrations.includes(t))
        for (const m of await readModuleMigrations(current.dir, newer))
          if (isContractMigration(m.sql))
            throw new Error(
              `module ${id} cannot roll back from ${current.version} to ${target}: migration ${m.tag}, applied after ${target}, is -- ee:contract (it removed or changed what ${target} reads)`,
            )
        await loader.loadVersion(targetDir)
        await store.record({
          id,
          version: target,
          previousVersion: current.version,
          installedBy: by,
        })
        return { id, version: target, previousVersion: current.version }
      }),
    loadAll: () =>
      inModuleLifecycle('load all', async () => {
        const dist = await readDistribution(root)
        if (dist === null) log(`[modules] no official modules: ${root} does not exist`)
        const records = await store.list()
        const want = new Map<string, string>(Object.entries(dist ?? {}))
        for (const r of records) {
          const version = bootVersion(r, dist?.[r.id] ?? null)!
          if (version !== r.version)
            log(`[modules] ${r.id}: this release ships ${version}, newer than the installed ${r.version}`)
          want.set(r.id, version)
        }
        const loaded: string[] = []
        const failed: { id: string; error: string }[] = []
        for (const [id, version] of [...want].sort(([a], [b]) => a.localeCompare(b))) {
          try {
            await loader.loadVersion(requireBundle(id, version))
            loaded.push(id)
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err)
            logError(`[modules] official module ${id} ${version} did NOT load: ${error}`, err)
            failed.push({ id, error })
          }
        }
        return { loaded, failed }
      }),
  }
}

/**
 * `<installedRoot>/node_modules` → the running core's node_modules, (re)made when it points
 * elsewhere (a core upgrade moves the app): a bundle's bare imports resolve from the core.
 */
function linkCoreNodeModules(installedRoot: string, coreNodeModules: string): void {
  const link = join(installedRoot, 'node_modules')
  let current: string | null = null
  try {
    const st = lstatSync(link)
    if (!st.isSymbolicLink())
      throw new Error(`${link} exists and is not a link to the core's node_modules; remove it`)
    current = readlinkSync(link)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  if (current === coreNodeModules) return
  if (current !== null) unlinkSync(link)
  symlinkSync(coreNodeModules, link, 'dir')
}

/** ee's settings.releaseSource, over its socket (GET /v1/upgrade). */
async function liveReleaseSource(): Promise<ReleaseSource | null> {
  const { EeClient } = await import('$lib/server/ee/client')
  return (await new EeClient().upgrade()).source
}

/**
 * The process's host lives on globalThis, not in this file's scope: in dev, Vite's SSR full reload
 * evaluates this file (and the whole core) again in the same process, and the boot that follows
 * must find the previous host, whose modules are still running.
 */
const HOST_SLOT = Symbol.for('eigen.official-module-host')
const slot = globalThis as unknown as Record<symbol, OfficialModuleHost | undefined>

/**
 * Boot: creates the process's host and loads every official module (never throws for one
 * module). A re-composed boot (a fresh kernel) first stops the previous host's modules, so none
 * of them still holds a tick, job handler, port or mount, then gets a fresh host bound to its kernel.
 */
export async function startOfficialModules(
  deps: Parameters<typeof createOfficialModuleHost>[0],
): Promise<OfficialModuleHost> {
  const previous = slot[HOST_SLOT]
  if (previous) await previous.loader.stopAll()
  const host = createOfficialModuleHost(deps)
  slot[HOST_SLOT] = host
  await host.loadAll()
  return host
}

/** The process's host (the kernel.module_release_* tools); loud when boot never started it. */
export function officialModuleHost(): OfficialModuleHost {
  const host = slot[HOST_SLOT]
  if (!host)
    throw new Error(
      'the official-module loader is not started in this process (boot did not run startOfficialModules)',
    )
  return host
}
