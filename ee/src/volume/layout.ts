import { z } from 'zod'
import { PATHS } from '../paths.ts'

/**
 * The encrypted data volume of a self-hosted server (plan/phase-server-encryption.md): a LUKS2
 * container in a sparse file. The company's folders live in it and are bind-mounted onto their old
 * paths. Everything needed to open it at boot is outside it, in /etc/ee-volume; the key is in eCloud.
 */
export const VOLUME = {
  dir: '/etc/ee-volume',
  config: '/etc/ee-volume/config.json',
  /** The server's own Ed25519 key for asking eCloud (PKCS8 DER, base64). It opens nothing by itself. */
  serverKey: '/etc/ee-volume/server.key',
  job: '/etc/ee-volume/job.json',
  image: '/var/lib/ee-volume.img',
  mapper: 'ee-volume',
  device: '/dev/mapper/ee-volume',
  mount: '/var/lib/ee-volume',
  /**
   * The boot unit's own copy of ee and node. An update or a rollback may put an ee here that knows no
   * `volume unlock`, or drop this node: the server must still open its data at the next boot.
   */
  bin: '/opt/ee/volume',
  /** Key material for one cryptsetup call (tmpfs, removed right after). */
  keyDir: '/run/ee-volume',
} as const

/** Not `ee-*`: the `ee-.service.d` drop-in below applies to every unit with that prefix, and these must not wait for themselves. */
export const VOLUME_UNIT = 'eevolume.service'
export const ENCRYPT_UNIT = 'eevolume-encrypt.service'
export const WIPE_UNIT = 'eevolume-wipe.service'

export type Moved = { path: string; name: string; optional?: true }
/** The folders in the volume. `optional`: a server without it is fine (journald may keep its log in memory). */
export const MOVED: readonly Moved[] = [
  { path: '/var/lib/postgresql', name: 'postgresql' },
  { path: '/var/lib/private/ee-state', name: 'ee-state' },
  { path: PATHS.root, name: 'ee' },
  { path: '/etc/ee', name: 'etc-ee' },
  { path: '/var/log/postgresql', name: 'log-postgresql', optional: true },
  { path: '/var/log/journal', name: 'log-journal', optional: true },
]
export const plainPath = (path: string): string => `${path}.ee-plain`

export const volumeConfigSchema = z
  .object({
    version: z.literal(1),
    /** moving: the folders are being swapped, a boot puts them back. encrypted: the volume holds the live data. */
    state: z.enum(['connected', 'moving', 'encrypted']),
    cloud: z.url(),
    serverId: z.uuid(),
    /** The folders in the volume (MOVED minus the optional ones this server does not have). */
    folders: z.array(z.object({ path: z.string().startsWith('/'), name: z.string().regex(/^[a-z-]+$/) }).strict()),
    encryptedAt: z.iso.datetime().nullable(),
    /** The unencrypted folders are overwritten and gone. */
    wipedAt: z.iso.datetime().nullable(),
  })
  .strict()
export type VolumeConfig = z.infer<typeof volumeConfigSchema>

/** Units that read the volume and so wait for it. `ee-.service.d` covers every `ee-*.service` (slots, env, backup, modules). */
export const WAITING_UNITS = ['postgresql.service', 'postgresql@.service', 'ee.service', 'ee-.service'] as const
export const dropInPath = (unit: string): string => `${PATHS.unitDir}/${unit}.d/50-ee-volume.conf`
export const DROP_IN = ['# Managed by ee: this unit reads the encrypted data volume.', '[Unit]', `Requires=${VOLUME_UNIT}`, `After=${VOLUME_UNIT}`, ''].join('\n')

export function renderVolumeUnit(): string {
  return [
    '[Unit]',
    'Description=eigenEnterprise: open the encrypted data volume (key from eCloud)',
    'Wants=network-online.target',
    'After=network-online.target local-fs.target',
    '',
    '[Service]',
    'Type=oneshot',
    'RemainAfterExit=yes',
    // eCloud may be down when this server boots: keep asking, the services wait.
    'TimeoutStartSec=infinity',
    `ExecStart=${VOLUME.bin}/node ${VOLUME.bin}/ee.mjs volume unlock`,
    `ExecStop=${VOLUME.bin}/node ${VOLUME.bin}/ee.mjs volume lock`,
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n')
}

export function renderWipeUnit(): string {
  return [
    '[Unit]',
    'Description=eigenEnterprise: overwrite the unencrypted copies left by the move',
    `Requires=${VOLUME_UNIT}`,
    `After=${VOLUME_UNIT}`,
    '',
    '[Service]',
    'Type=oneshot',
    'TimeoutStartSec=infinity',
    'Nice=10',
    'IOSchedulingClass=idle',
    `ExecStart=${VOLUME.bin}/node ${VOLUME.bin}/ee.mjs volume wipe`,
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n')
}

const GiB = 1024 ** 3
/** Kept free outside the volume for the system, updates and logs. */
export const RESERVE_BYTES = 10 * GiB

/** The volume's size, or why this server has no room: the old and the new copy exist side by side until the wipe. */
export function planSize(i: { dataBytes: number; freeBytes: number }): { sizeBytes: number } | { refused: string } {
  const needed = Math.ceil(i.dataBytes * 1.15) + 1 * GiB + 2 * GiB
  const gb = (n: number) => `${Math.ceil(n / GiB)} GB`
  if (i.freeBytes < needed) return { refused: `this server needs ${gb(needed)} free to copy ${gb(i.dataBytes)} of data, and has ${gb(i.freeBytes)}` }
  const sizeBytes = Math.max(i.dataBytes + i.freeBytes - RESERVE_BYTES, needed)
  return { sizeBytes: Math.floor(sizeBytes / GiB) * GiB }
}
