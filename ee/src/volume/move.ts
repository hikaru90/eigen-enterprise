import { mustRun, type System } from '../system.ts'
import { ENCRYPT_UNIT, MOVED, plainPath, planSize, VOLUME, VOLUME_UNIT, WIPE_UNIT, type VolumeConfig } from './layout.ts'
import { closeVolume, createVolume, installUnits, mountVolume, openVolume, putBack, readConfig, removeUnits, setAside, writeConfig, type Swap } from './volume.ts'

/**
 * The move onto the encrypted volume (plan/phase-server-encryption.md §3), run by eevolume-encrypt.service.
 * Until `state: encrypted` is written, every failure ends with the unencrypted folders live again.
 */
export const MOVE_STEPS = ['checking', 'creating', 'copying', 'stopping', 'final-copy', 'switching', 'starting', 'wiping', 'done'] as const
export type MoveStep = (typeof MOVE_STEPS)[number]

export type MoveDeps = {
  sys: System
  swap: Swap
  node: string
  key(): Promise<string>
  recoveryCode: string
  step(step: MoveStep): Promise<void>
  log(line: string): void
  /** Why the services that were running are not all answering yet, or null. */
  unhealthy(): Promise<string | null>
}

const COPY_MS = 6 * 60 * 60_000
const HEALTH_TRIES = 60
/** Work that must not be cut off: an update (own or the hosting's), a restore, a backup. */
const BUSY_UNITS = /^ee-(upgrade|fleet-upgrade|restore|backup)\.service$/

export async function foldersHere(sys: System): Promise<VolumeConfig['folders']> {
  const out: VolumeConfig['folders'] = []
  for (const f of MOVED) {
    if (await sys.exists(f.path)) out.push({ path: f.path, name: f.name })
    else if (!f.optional) throw new Error(`${f.path} does not exist on this server`)
  }
  return out
}

/** Room, swap and packages: everything that can be refused while nothing has changed. */
export async function preflight(sys: System): Promise<{ sizeBytes: number; dataBytes: number }> {
  if ((await mustRun(sys, 'swapon', ['--show', '--noheadings'])).trim()) throw new Error('this server has swap: memory would be written to the disk unencrypted. Turn swap off first')
  if ((await sys.run('systemd-detect-virt', ['--container', '--quiet'])).code === 0) throw new Error('this server is a container: it cannot open an encrypted volume itself, its host encrypts it')
  if (await sys.exists(VOLUME.image)) throw new Error(`${VOLUME.image} already exists`)
  const folders = await foldersHere(sys)
  for (const f of folders) if (await sys.exists(plainPath(f.path))) throw new Error(`${plainPath(f.path)} already exists`)
  // A rename across file systems is not atomic: every folder must be on the same disk as the volume.
  const devices = new Set((await mustRun(sys, 'stat', ['-c', '%d', '/var/lib', ...folders.map((f) => f.path)])).trim().split('\n'))
  if (devices.size !== 1) throw new Error('the data of this server is spread over several disks; this move only handles one')
  const dataBytes = (await mustRun(sys, 'du', ['-sxB1', ...folders.map((f) => f.path)], { timeoutMs: COPY_MS })).trim().split('\n').reduce((n, l) => n + Number(l.split('\t')[0]), 0)
  const freeBytes = Number((await mustRun(sys, 'df', ['-B1', '--output=avail', '/var/lib'])).trim().split('\n').at(-1))
  const size = planSize({ dataBytes, freeBytes })
  if ('refused' in size) throw new Error(size.refused)
  return { sizeBytes: size.sizeBytes, dataBytes }
}

const RSYNC = ['-aHAXS', '--numeric-ids', '--one-file-system', '--delete']

async function copyAll(sys: System, folders: VolumeConfig['folders'], live: boolean): Promise<void> {
  for (const f of folders) {
    const args = [...RSYNC, `${f.path}/`, `${VOLUME.mount}/${f.name}/`]
    const r = await sys.run('rsync', args, { timeoutMs: COPY_MS })
    // 24: files vanished while a running service was copied. Expected on the first copy only.
    if (r.code !== 0 && !(live && r.code === 24)) throw new Error(`copying ${f.path} failed (rsync exit ${r.code}): ${r.stderr.trim().slice(-1000)}`)
  }
}

/** Every file read again on both sides and compared: an empty list, or the move stops. */
async function compareAll(sys: System, folders: VolumeConfig['folders']): Promise<void> {
  for (const f of folders) {
    const diff = (await mustRun(sys, 'rsync', [...RSYNC, '--checksum', '--dry-run', '--itemize-changes', `${f.path}/`, `${VOLUME.mount}/${f.name}/`], { timeoutMs: COPY_MS })).trim()
    if (diff) throw new Error(`the copy of ${f.path} differs from the original: ${diff.slice(0, 500)}`)
  }
}

/** ee's own units that run now (slots, modules, timer), so the same ones are started again. */
async function runningUnits(sys: System): Promise<string[]> {
  const out = await mustRun(sys, 'systemctl', ['list-units', '--plain', '--no-legend', '--state=active,activating', 'ee-*.service', 'ee-*.timer'])
  return out
    .split('\n')
    .map((l) => l.trim().split(/\s+/)[0]!)
    .filter((u) => /^ee-[a-z0-9-]+\.(service|timer)$/.test(u))
}

export async function move(d: MoveDeps): Promise<void> {
  const { sys } = d
  const before = await readConfig(sys)
  if (!before || before.state !== 'connected') throw new Error('this server is not connected to eCloud, or is already encrypted')

  await d.step('checking')
  await mustRun(sys, 'apt-get', ['install', '-y', '-q', '--no-install-recommends', 'cryptsetup-bin', 'rsync'], { env: { DEBIAN_FRONTEND: 'noninteractive' } })
  const { sizeBytes } = await preflight(sys)
  const folders = await foldersHere(sys)
  const c: VolumeConfig = { ...before, folders, encryptedAt: null, wipedAt: null }
  const mark = `${VOLUME.keyDir}/moving`

  const dropVolume = async () => {
    await closeVolume(sys, [])
    await sys.remove(VOLUME.image)
  }

  let units: string[] = []
  let stopped = false
  let switched = false
  const start = async (list: string[]) => void (list.length && (await mustRun(sys, 'systemctl', ['start', ...list])))
  try {
    await d.step('creating')
    await createVolume(sys, { sizeBytes, key: await d.key(), recoveryCode: d.recoveryCode })
    // The recovery code must open the volume before anything depends on it.
    await closeVolume(sys, [])
    await openVolume(sys, d.recoveryCode)
    await mountVolume(sys)

    await d.step('copying')
    await copyAll(sys, folders, true)

    await d.step('stopping')
    units = await runningUnits(sys)
    const busy = units.find((u) => BUSY_UNITS.test(u))
    if (busy) throw new Error(`${busy} is running; try again when it is finished`)
    stopped = true
    await mustRun(sys, 'systemctl', ['stop', 'caddy.service', 'ee.service', ...units])
    await mustRun(sys, 'systemctl', ['stop', 'postgresql.service', 'postgresql@*.service'])
    if (folders.some((f) => f.name === 'log-journal')) await mustRun(sys, 'journalctl', ['--relinquish-var'])

    await d.step('final-copy')
    await copyAll(sys, folders, false)
    await compareAll(sys, folders)
    await closeVolume(sys, [])

    await d.step('switching')
    await sys.mkdirp(VOLUME.keyDir, 0o700)
    await sys.writeFile(mark, '', 0o600)
    switched = true
    await writeConfig(sys, { ...c, state: 'moving' })
    await installUnits(sys, d.node)
    await setAside(sys, d.swap, folders)
    // The same unit and the same call to eCloud as at every later boot.
    await mustRun(sys, 'systemctl', ['start', VOLUME_UNIT], { timeoutMs: 5 * 60_000 })

    await d.step('starting')
    // The edge stays closed: nobody writes to the new copy while it can still be rolled back.
    await start(['postgresql.service', ...units])
    let why = await d.unhealthy()
    for (let i = 0; why !== null && i < HEALTH_TRIES; i++) {
      await sys.sleep(5_000)
      why = await d.unhealthy()
    }
    if (why !== null) throw new Error(`the app did not come back on the encrypted volume: ${why}`)
    await writeConfig(sys, { ...c, state: 'encrypted', encryptedAt: sys.now().toISOString() })
  } catch (err) {
    const reason = (err as Error).message
    d.log(`✗ ${reason}`)
    d.log('→ putting the unencrypted folders back')
    try {
      if (switched) {
        if (units.length) await mustRun(sys, 'systemctl', ['stop', ...units])
        await mustRun(sys, 'systemctl', ['stop', 'postgresql.service', 'postgresql@*.service'])
        if (await sys.exists(`/etc/systemd/system/${VOLUME_UNIT}`)) await mustRun(sys, 'systemctl', ['stop', VOLUME_UNIT])
        await closeVolume(sys, folders)
        await putBack(sys, d.swap, folders)
        await writeConfig(sys, before)
        await removeUnits(sys)
        await sys.remove(mark)
      }
      await dropVolume()
      if (stopped) {
        if (folders.some((f) => f.name === 'log-journal')) await mustRun(sys, 'journalctl', ['--flush'])
        await start(['postgresql.service', ...units, 'ee.service', 'caddy.service'])
      }
    } catch (undo) {
      throw new Error(`${reason}. Putting the old state back failed too: ${(undo as Error).message}. The unencrypted data is kept (*.ee-plain); a reboot puts it back`, { cause: undo })
    }
    throw new Error(`${reason}. Nothing was encrypted, the server runs as before`, { cause: err })
  }

  // From here the volume is live: a failure below is reported, never rolled back.
  await sys.remove(mark)
  await start(['ee.service', 'caddy.service'])
  await d.step('wiping')
  await mustRun(sys, 'systemctl', ['start', WIPE_UNIT], { timeoutMs: COPY_MS })
  await d.step('done')
}

export async function launchMove(sys: System, jobId: string): Promise<void> {
  await mustRun(sys, 'systemd-run', [`--unit=${ENCRYPT_UNIT}`, '--description=eigenEnterprise: encrypt the server data (Settings → Encryption)', '--collect', '--quiet', '--property=Type=exec', '/usr/local/bin/ee', 'volume', 'encrypt', '--job', jobId])
}
