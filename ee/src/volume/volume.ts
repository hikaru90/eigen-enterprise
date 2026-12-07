import { randomBytes } from 'node:crypto'
import { rename, rmdir } from 'node:fs/promises'
import { mustRun, type System } from '../system.ts'
import { CloudError } from './cloud.ts'
import { DROP_IN, dropInPath, plainPath, renderVolumeUnit, renderWipeUnit, VOLUME, VOLUME_UNIT, volumeConfigSchema, WAITING_UNITS, WIPE_UNIT, type VolumeConfig } from './layout.ts'
import { PATHS } from '../paths.ts'

/** Opening, closing and swapping the encrypted volume: the steps the boot, the move and the rollback share. */

const LONG = 6 * 60 * 60_000

/** The two file operations System has no seam for; overridable in tests. */
export type Swap = { rename(from: string, to: string): Promise<void>; rmdir(path: string): Promise<void> }
export const realSwap: Swap = { rename, rmdir }

export async function readConfig(sys: System): Promise<VolumeConfig | null> {
  const raw = await sys.readFile(VOLUME.config)
  return raw === null ? null : volumeConfigSchema.parse(JSON.parse(raw))
}
export async function writeConfig(sys: System, c: VolumeConfig): Promise<void> {
  await sys.writeFile(VOLUME.config, JSON.stringify(volumeConfigSchema.parse(c), null, 2) + '\n', 0o600)
}

/** Crockford base32 without I, L, O, U: 160 bits, `EEV1-XXXX-…` (8 groups). */
export function newRecoveryCode(bytes: Buffer = randomBytes(20)): string {
  const abc = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let bits = ''
  for (const b of bytes) bits += b.toString(2).padStart(8, '0')
  const chars = bits.match(/.{5}/g)!.map((b) => abc[Number.parseInt(b, 2)]!).join('')
  return `EEV1-${chars.match(/.{4}/g)!.join('-')}`
}
/** What a person typed → the exact passphrase (case, spaces, and the letters people confuse). */
export function normalizeRecoveryCode(raw: string): string {
  const s = raw.toUpperCase().replace(/[\s-]/g, '').replace(/^EEV1/, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(s)) throw new Error('that is not a recovery code for the encrypted volume (EEV1- and 32 characters)')
  return `EEV1-${s.match(/.{4}/g)!.join('-')}`
}

/** Run with a secret in a root-only tmpfs file that is gone afterwards: never in argv, never on disk. */
async function withKeyFile<T>(sys: System, name: string, secret: string, fn: (path: string) => Promise<T>): Promise<T> {
  const path = `${VOLUME.keyDir}/${name}`
  await sys.mkdirp(VOLUME.keyDir, 0o700)
  await sys.writeFile(path, secret, 0o600)
  try {
    return await fn(path)
  } finally {
    await sys.remove(path)
  }
}

export async function createVolume(sys: System, i: { sizeBytes: number; key: string; recoveryCode: string }): Promise<void> {
  await mustRun(sys, 'truncate', ['-s', String(i.sizeBytes), VOLUME.image])
  await mustRun(sys, 'chmod', ['600', VOLUME.image])
  // Both secrets are random (256 and 160 bits): stretching them adds boot time and memory, not safety.
  const pbkdf = ['--pbkdf', 'pbkdf2', '--pbkdf-force-iterations', '1000']
  await withKeyFile(sys, 'key', i.key, (key) =>
    withKeyFile(sys, 'recovery', i.recoveryCode, async (recovery) => {
      await mustRun(sys, 'cryptsetup', ['luksFormat', '--batch-mode', '--type', 'luks2', '--cipher', 'aes-xts-plain64', '--key-size', '512', ...pbkdf, '--key-file', key, VOLUME.image])
      await mustRun(sys, 'cryptsetup', ['luksAddKey', '--batch-mode', ...pbkdf, '--key-file', key, VOLUME.image, recovery])
    }),
  )
  await openVolume(sys, i.key)
  await mustRun(sys, 'mkfs.ext4', ['-q', '-m', '0', '-L', 'ee-volume', VOLUME.device])
}

const isOpen = (sys: System) => sys.exists(VOLUME.device)
const isMounted = async (sys: System, path: string) => (await sys.run('mountpoint', ['-q', path])).code === 0

/** Open with eCloud's key or the recovery code. Discard: space freed inside is given back to the disk. */
export async function openVolume(sys: System, secret: string): Promise<void> {
  if (await isOpen(sys)) return
  await withKeyFile(sys, 'open', secret, (f) => mustRun(sys, 'cryptsetup', ['open', '--type', 'luks2', '--allow-discards', '--key-file', f, VOLUME.image, VOLUME.mapper]))
}

export async function mountVolume(sys: System): Promise<void> {
  await sys.mkdirp(VOLUME.mount, 0o700)
  if (!(await isMounted(sys, VOLUME.mount))) await mustRun(sys, 'mount', ['-o', 'noatime,discard', VOLUME.device, VOLUME.mount])
}

export async function bindFolders(sys: System, folders: VolumeConfig['folders']): Promise<void> {
  for (const f of folders) {
    const inside = `${VOLUME.mount}/${f.name}`
    if (!(await sys.exists(inside))) throw new Error(`the encrypted volume has no ${f.name}; nothing is started on an empty folder`)
    if (!(await isMounted(sys, f.path))) await mustRun(sys, 'mount', ['--bind', inside, f.path])
  }
  // journald kept its log in memory until now (its own flush unit is masked while encrypted).
  if (folders.some((f) => f.name === 'log-journal')) await mustRun(sys, 'journalctl', ['--flush'])
}

/** Unmount everything and close. Throws when something still uses it. */
export async function closeVolume(sys: System, folders: VolumeConfig['folders']): Promise<void> {
  if (folders.some((f) => f.name === 'log-journal')) await mustRun(sys, 'journalctl', ['--relinquish-var'])
  for (const f of [...folders].reverse()) if (await isMounted(sys, f.path)) await mustRun(sys, 'umount', [f.path])
  if (await isMounted(sys, VOLUME.mount)) await mustRun(sys, 'umount', [VOLUME.mount])
  if (await isOpen(sys)) await mustRun(sys, 'cryptsetup', ['close', VOLUME.mapper])
}

export async function installUnits(sys: System, node: string): Promise<void> {
  await sys.mkdirp(VOLUME.bin, 0o755)
  await mustRun(sys, 'cp', ['--dereference', node, `${VOLUME.bin}/node`])
  await mustRun(sys, 'cp', ['--dereference', '/opt/ee/ee.mjs', `${VOLUME.bin}/ee.mjs`])
  await sys.writeFile(`${PATHS.unitDir}/${VOLUME_UNIT}`, renderVolumeUnit())
  await sys.writeFile(`${PATHS.unitDir}/${WIPE_UNIT}`, renderWipeUnit())
  for (const u of WAITING_UNITS) await sys.writeFile(dropInPath(u), DROP_IN)
  await mustRun(sys, 'systemctl', ['daemon-reload'])
  await mustRun(sys, 'systemctl', ['enable', '--quiet', VOLUME_UNIT, WIPE_UNIT])
  await mustRun(sys, 'systemctl', ['mask', '--quiet', 'systemd-journal-flush.service'])
}

export async function removeUnits(sys: System): Promise<void> {
  await mustRun(sys, 'systemctl', ['unmask', '--quiet', 'systemd-journal-flush.service'])
  if (await sys.exists(`${PATHS.unitDir}/${VOLUME_UNIT}`)) await mustRun(sys, 'systemctl', ['disable', '--quiet', VOLUME_UNIT, WIPE_UNIT])
  for (const u of WAITING_UNITS) await sys.remove(dropInPath(u))
  for (const u of [VOLUME_UNIT, WIPE_UNIT]) await sys.remove(`${PATHS.unitDir}/${u}`)
  await sys.remove(VOLUME.bin)
  await mustRun(sys, 'systemctl', ['daemon-reload'])
}

/** Each folder → `<path>.ee-plain`, and an empty mount point with the same owner and mode in its place. */
export async function setAside(sys: System, swap: Swap, folders: VolumeConfig['folders']): Promise<void> {
  for (const f of folders) {
    await swap.rename(f.path, plainPath(f.path))
    await sys.mkdirp(f.path, 0o700)
    await mustRun(sys, 'chown', [`--reference=${plainPath(f.path)}`, f.path])
    await mustRun(sys, 'chmod', [`--reference=${plainPath(f.path)}`, f.path])
  }
  await mustRun(sys, 'sync', [])
}

/**
 * Put the unencrypted folders back, wherever the swap stopped. rmdir, never a recursive delete: a
 * mount point that is not empty means the state is not what this assumes, and nothing is removed.
 */
export async function putBack(sys: System, swap: Swap, folders: VolumeConfig['folders']): Promise<void> {
  for (const f of folders) {
    if (!(await sys.exists(plainPath(f.path)))) continue
    if (await sys.exists(f.path)) await swap.rmdir(f.path)
    await swap.rename(plainPath(f.path), f.path)
  }
  await mustRun(sys, 'sync', [])
}

export type UnlockDeps = { sys: System; swap: Swap; key(): Promise<string>; log(line: string): void }

/**
 * `ee volume unlock`, run by eevolume.service before every service that reads the data. eCloud down or
 * refusing (blocked, another address): keep asking, because either can change without a visit here.
 */
export async function unlock(d: UnlockDeps): Promise<'opened' | 'put-back'> {
  const c = await readConfig(d.sys)
  if (!c || c.state === 'connected') throw new Error('this server has no encrypted volume')
  if (c.state === 'moving' && !(await d.sys.exists(`${VOLUME.keyDir}/moving`))) {
    // Not the move itself (it leaves that mark in tmpfs): the server went down in the middle of it.
    d.log('the move to the encrypted volume was cut off; putting the unencrypted folders back')
    await putBack(d.sys, d.swap, c.folders)
    await writeConfig(d.sys, { ...c, state: 'connected' })
    await removeUnits(d.sys)
    await d.sys.remove(VOLUME.image)
    if (c.folders.some((f) => f.name === 'log-journal')) await mustRun(d.sys, 'journalctl', ['--flush'])
    return 'put-back'
  }
  let said = ''
  while (!(await isOpen(d.sys))) {
    try {
      await openVolume(d.sys, await d.key())
    } catch (err) {
      if (!(err instanceof CloudError)) throw err
      if (err.message !== said) d.log(`${err.message}; asking again every 15 seconds`)
      said = err.message
      await d.sys.sleep(15_000)
    }
  }
  await mountVolume(d.sys)
  await bindFolders(d.sys, c.folders)
  return 'opened'
}

/** Overwrite and delete the unencrypted copies. Safe to repeat: it ends when none is left. */
export async function wipePlain(sys: System, log: (l: string) => void): Promise<void> {
  const c = await readConfig(sys)
  if (!c || c.state !== 'encrypted' || c.wipedAt) return
  for (const f of c.folders) {
    const plain = plainPath(f.path)
    if (!(await sys.exists(plain))) continue
    // The volume must really be what is live at this path before its old copy goes.
    if (!(await isMounted(sys, f.path))) throw new Error(`${f.path} is not on the encrypted volume; its unencrypted copy is kept`)
    log(`overwriting ${plain}`)
    await mustRun(sys, 'find', [plain, '-xdev', '-type', 'f', '-exec', 'shred', '-n', '1', '--', '{}', '+'], { timeoutMs: LONG })
    await sys.remove(plain)
  }
  // Not every disk passes discards on; the overwrite above does not depend on it.
  const trim = await sys.run('fstrim', ['/'], { timeoutMs: LONG })
  if (trim.code !== 0) log(`the disk takes no discards: ${trim.stderr.trim()}`)
  await writeConfig(sys, { ...c, wipedAt: sys.now().toISOString() })
  log('no unencrypted copy is left')
}
