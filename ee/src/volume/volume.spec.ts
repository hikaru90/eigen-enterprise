import { describe, expect, it, vi } from 'vitest'
import type { System } from '../system.ts'
import { CloudError, connectServer, fetchVolumeKey, parseConnectCode } from './cloud.ts'
import { newBoxKey } from '../fleet/protocol.ts'
import { ENCRYPT_UNIT, MOVED, plainPath, planSize, renderVolumeUnit, renderWipeUnit, VOLUME, VOLUME_UNIT, WIPE_UNIT, type VolumeConfig } from './layout.ts'
import { move, type MoveDeps } from './move.ts'
import { VolumeService, type VolumeServiceDeps, type VolumeWaiting } from './service.ts'
import { watchEndsAt } from '../upgrade-job.ts'
import { newRecoveryCode, normalizeRecoveryCode, putBack, unlock, wipePlain } from './volume.ts'

const GB = 1024 ** 3
const ID = '0b9a7c3e-1f2d-4c5b-8a6e-9d8c7b6a5f4e'
const CLOUD = 'https://cloud.example.com'
const KEY = Buffer.alloc(32, 7).toString('base64')
const config = (patch: Partial<VolumeConfig> = {}): VolumeConfig => ({ version: 1, state: 'connected', cloud: CLOUD, serverId: ID, folders: [], encryptedAt: null, wipedAt: null, ...patch })
const FOLDERS = MOVED.map(({ path, name }) => ({ path, name }))

/** A server: paths that exist, mounts, an open mapper, and every command that ran. */
function box(o: { config?: VolumeConfig; fail?: (cmd: string) => string | null; diff?: string; swap?: string } = {}) {
  const files = new Map<string, string>()
  const dirs = new Set<string>(MOVED.map((m) => m.path))
  const mounts = new Set<string>()
  const ran: string[] = []
  if (o.config) files.set(VOLUME.config, JSON.stringify(o.config))
  const exists = (p: string) => files.has(p) || dirs.has(p)
  const sys: System = {
    readFile: async (p) => files.get(p) ?? null,
    writeFile: async (p, c) => void files.set(p, c),
    mkdirp: async (p) => void dirs.add(p),
    exists: async (p) => exists(p),
    remove: async (p) => void (files.delete(p), dirs.delete(p)),
    sha256File: async () => '',
    httpOk: async () => true,
    caddyLoad: async () => {},
    sleep: async () => {},
    now: () => new Date('2026-12-08T10:00:00.000Z'),
    run: async (cmd, args) => {
      const line = [cmd, ...args].join(' ')
      ran.push(line)
      const why = o.fail?.(line)
      if (why) return { code: 1, stdout: '', stderr: why }
      const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })
      if (cmd === 'truncate') files.set(VOLUME.image, '')
      if (cmd === 'cryptsetup' && args[0] === 'open') files.set(VOLUME.device, '')
      if (cmd === 'cryptsetup' && args[0] === 'close') files.delete(VOLUME.device)
      if (cmd === 'mount') {
        mounts.add(args.at(-1)!)
        if (args[0] !== '--bind') for (const m of MOVED) dirs.add(`${VOLUME.mount}/${m.name}`)
      }
      if (cmd === 'umount') mounts.delete(args[0]!)
      if (cmd === 'mountpoint') return { code: mounts.has(args[1]!) ? 0 : 1, stdout: '', stderr: '' }
      if (cmd === 'systemd-detect-virt') return { code: 1, stdout: '', stderr: '' }
      if (cmd === 'swapon') return ok(o.swap ?? '')
      if (cmd === 'stat') return ok(args.slice(2).map(() => '1').join('\n'))
      if (cmd === 'du') return ok(args.slice(1).map((p) => `${GB}\t${p}`).join('\n'))
      if (cmd === 'df') return ok(`Avail\n${80 * GB}`)
      if (cmd === 'rsync' && args.includes('--dry-run')) return ok(o.diff ?? '')
      if (cmd === 'systemctl' && args[0] === 'list-units') return ok('ee-os-a.service loaded active\nee-backup.timer loaded active')
      if (line === `systemctl start ${VOLUME_UNIT}`) await unlock({ sys, swap, key: async () => KEY, log: () => {} })
      if (line === `systemctl stop ${VOLUME_UNIT}`) for (const m of [...mounts]) mounts.delete(m)
      return ok()
    },
  }
  const swap = {
    rename: async (a: string, b: string) => {
      if (!exists(a) || exists(b)) throw new Error(`rename ${a} → ${b}`)
      if (dirs.delete(a)) dirs.add(b)
    },
    rmdir: async (p: string) => {
      if (mounts.has(p) || !dirs.delete(p)) throw new Error(`rmdir ${p}`)
    },
  }
  const saved = () => JSON.parse(files.get(VOLUME.config)!) as VolumeConfig
  return { sys, swap, files, dirs, mounts, ran, saved }
}
const deps = (b: ReturnType<typeof box>, patch: Partial<MoveDeps> = {}): MoveDeps => ({
  sys: b.sys, swap: b.swap, node: '/node', key: async () => KEY, recoveryCode: newRecoveryCode(), step: async () => {}, log: () => {}, unhealthy: async () => null, ...patch,
})
const asBefore = (b: ReturnType<typeof box>) => {
  for (const m of MOVED) {
    expect(b.dirs.has(m.path)).toBe(true)
    expect(b.dirs.has(plainPath(m.path))).toBe(false)
  }
  expect(b.mounts.size).toBe(0)
  expect(b.files.has(VOLUME.image)).toBe(false)
  expect(b.saved().state).toBe('connected')
  expect([...b.files.keys()].filter((f) => f.includes('/systemd/'))).toEqual([])
}

describe('the codes', () => {
  it('a recovery code survives how people type it, and nothing else passes', () => {
    const code = newRecoveryCode(Buffer.alloc(20, 0))
    expect(code).toBe(`EEV1-${Array(8).fill('0000').join('-')}`)
    expect(normalizeRecoveryCode(code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o'))).toBe(code)
    const random = newRecoveryCode()
    expect(normalizeRecoveryCode(` ${random} `)).toBe(random)
    expect(() => normalizeRecoveryCode('EEV1-1234')).toThrow(/not a recovery code/)
  })

  it('a connection code names an https eCloud', () => {
    const make = (o: string) => `eec1.${Buffer.from(o).toString('base64url')}.${'t'.repeat(43)}`
    expect(parseConnectCode(`${make(CLOUD)}\n`)).toEqual({ cloud: CLOUD, token: 't'.repeat(43) })
    for (const bad of ['', 'hello', make('http://cloud.example.com'), make(`${CLOUD}/path`)]) expect(() => parseConnectCode(bad)).toThrow(CloudError)
  })
})

describe('eCloud', () => {
  const d = (status: number, body: unknown) => ({ now: () => 1, fetch: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch })
  const ask = (x: ReturnType<typeof d>) => fetchVolumeKey(x, { cloud: CLOUD, serverId: ID, privateKey: newBoxKey().privateKey, reason: 'boot' })
  it('a refusal and an outage are told apart, and an answer never ends up in a message', async () => {
    expect(await ask(d(200, { key: KEY }))).toBe(KEY)
    await expect(ask(d(403, { error: 'blocked' }))).rejects.toMatchObject({ kind: 'refused', message: expect.stringContaining('blocked') })
    await expect(ask(d(502, {}))).rejects.toMatchObject({ kind: 'unreachable' })
    await expect(ask(d(200, { key: 'short-secret' }))).rejects.toThrow(/without a key$/)
    await expect(connectServer(d(401, { error: 'used' }), { cloud: CLOUD, token: 't'.repeat(43), publicKey: 'p'.repeat(44), name: 'os.example.com' })).rejects.toMatchObject({ kind: 'refused' })
  })
})

describe('layout', () => {
  it('the boot does not depend on the installed release: its units run their own copy of ee and node', () => {
    for (const unit of [renderVolumeUnit(), renderWipeUnit()]) {
      expect(unit).toContain('ExecStart=/opt/ee/volume/node /opt/ee/volume/ee.mjs volume ')
      expect(unit).not.toMatch(/\/opt\/ee\/(ee\.mjs|runtimes)/)
    }
  })
  it('its own units never match the ee-* drop-in that makes units wait for the volume', () => {
    for (const u of [VOLUME_UNIT, ENCRYPT_UNIT, WIPE_UNIT]) expect(u.startsWith('ee-')).toBe(false)
  })
  it('needs room for both copies, and leaves 10 GB to the system', () => {
    expect(planSize({ dataBytes: 30 * GB, freeBytes: 86 * GB })).toEqual({ sizeBytes: 106 * GB })
    expect(planSize({ dataBytes: 30 * GB, freeBytes: 30 * GB })).toMatchObject({ refused: expect.stringContaining('38 GB free') })
  })
})

describe('the move', () => {
  it('ends on the volume: edge opened only after the health check, then the old copies go', async () => {
    const b = box({ config: config() })
    const states: string[] = []
    await move(deps(b, { unhealthy: async () => (states.push(b.saved().state, String(b.ran.includes('systemctl start ee.service caddy.service'))), null) }))
    expect(states).toEqual(['moving', 'false'])
    expect(b.saved()).toMatchObject({ state: 'encrypted', encryptedAt: '2026-12-08T10:00:00.000Z', folders: FOLDERS })
    for (const m of MOVED) expect(b.mounts.has(m.path)).toBe(true)
    expect(b.ran).toContain('systemctl start ee.service caddy.service')
    expect(b.ran).toContain(`systemctl start ${WIPE_UNIT}`)
    expect(b.ran.join('\n')).not.toContain(KEY)
    expect([...b.files.keys()].filter((f) => f.startsWith(VOLUME.keyDir))).toEqual([])
  })

  it.each([
    ['the key is refused', {}, { key: async () => Promise.reject(new CloudError('refused', 'blocked')) }],
    ['the copy differs', { diff: '>fcst pg' }, {}],
    ['the volume unit fails', { fail: (l: string) => (l === `systemctl start ${VOLUME_UNIT}` ? 'no' : null) }, {}],
    ['the database does not start on it', { fail: (() => { let n = 0; return (l: string) => (l.startsWith('systemctl start postgresql') && n++ === 0 ? 'no' : null) })() }, {}],
    ['the app stays unhealthy', {}, { unhealthy: async () => 'os does not answer' }],
  ] as Array<[string, Parameters<typeof box>[0], Partial<MoveDeps>]>)('puts everything back when %s', async (_n, o, patch) => {
    const b = box({ config: config(), ...o })
    await expect(move(deps(b, patch))).rejects.toThrow(/Nothing was encrypted, the server runs as before$/)
    asBefore(b)
    if (b.ran.some((l) => l.startsWith('systemctl stop caddy'))) expect(b.ran.at(-1)).toBe('systemctl start postgresql.service ee-os-a.service ee-backup.timer ee.service caddy.service')
  })

  it('refuses a server with swap, before anything is stopped', async () => {
    const b = box({ config: config(), swap: '/swapfile file 2G' })
    await expect(move(deps(b))).rejects.toThrow(/swap/)
    expect(b.ran.some((l) => l.startsWith('systemctl stop'))).toBe(false)
  })
})

describe('boot', () => {
  it('a move that was cut off is undone wherever it stopped, without asking for the key', async () => {
    for (let done = 0; done <= MOVED.length; done++) {
      const b = box({ config: config({ state: 'moving', folders: FOLDERS }) })
      for (const m of MOVED.slice(0, done)) {
        await b.swap.rename(m.path, plainPath(m.path))
        // The last one was renamed, and the power went before its mount point was made.
        if (m !== MOVED[done - 1]) b.dirs.add(m.path)
      }
      b.files.set(VOLUME.image, '')
      const key = vi.fn()
      expect(await unlock({ sys: b.sys, swap: b.swap, key, log: () => {} })).toBe('put-back')
      expect(key).not.toHaveBeenCalled()
      asBefore(b)
    }
  })

  it('keeps asking while eCloud is down or refuses, then opens', async () => {
    const b = box({ config: config({ state: 'encrypted', folders: FOLDERS }) })
    const key = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new CloudError('unreachable', 'down')).mockRejectedValueOnce(new CloudError('refused', 'blocked')).mockResolvedValue(KEY)
    expect(await unlock({ sys: b.sys, swap: b.swap, key, log: () => {} })).toBe('opened')
    expect(key).toHaveBeenCalledTimes(3)
    expect(b.mounts.size).toBe(MOVED.length + 1)
  })
})

it('never removes a mount point that is not empty', async () => {
  const b = box({ config: config({ state: 'moving', folders: FOLDERS }) })
  await b.swap.rename('/etc/ee', plainPath('/etc/ee'))
  b.dirs.add('/etc/ee')
  await expect(putBack(b.sys, { ...b.swap, rmdir: async () => Promise.reject(new Error('ENOTEMPTY')) }, FOLDERS)).rejects.toThrow('ENOTEMPTY')
  expect(b.dirs.has(plainPath('/etc/ee'))).toBe(true)
})

it('the wipe keeps a copy whose folder is not on the volume', async () => {
  const b = box({ config: config({ state: 'encrypted', folders: FOLDERS }) })
  b.dirs.add(plainPath('/etc/ee'))
  await expect(wipePlain(b.sys, () => {})).rejects.toThrow(/copy is kept/)
  expect(b.dirs.has(plainPath('/etc/ee'))).toBe(true)
})

describe('the button', () => {
  function service(patch: Partial<VolumeServiceDeps> = {}, c: VolumeConfig | undefined = config()) {
    const b = box({ config: c })
    const launch = vi.fn(async () => {})
    const svc = new VolumeService({
      sys: b.sys, cloud: { now: () => 1, fetch: (async () => new Response(JSON.stringify({ serverId: ID }))) as unknown as typeof fetch },
      serverName: async () => 'os.example.com', managed: async () => false, lastBackupAt: async () => '2026-12-08T02:00:00.000Z', waiting: async () => null,
      launch, unitActive: async () => true, emit: async () => {}, ...patch,
    })
    return { b, svc, launch }
  }
  const author = 'human:1'

  it('starts with the code it showed last, once, and stores the code nowhere on disk', async () => {
    const { b, svc, launch } = service()
    const first = (await svc.recovery({ author })).recoveryCode
    const { recoveryCode } = await svc.recovery({ author })
    await expect(svc.encrypt({ recoveryCode: first, author })).rejects.toMatchObject({ status: 409 })
    await svc.encrypt({ recoveryCode, author })
    expect(launch).toHaveBeenCalledTimes(1)
    for (const [path, content] of b.files) if (content.includes(recoveryCode)) expect(path.startsWith('/run/')).toBe(true)
    await expect(svc.encrypt({ recoveryCode, author })).rejects.toMatchObject({ status: 409 })
  })

  it.each([
    ['no fresh backup', { lastBackupAt: async () => '2026-12-06T02:00:00.000Z' }, /backup/],
    ['an update runs', { waiting: async () => ({ for: 'update', until: null, message: 'an update is running' }) }, /update is running/],
  ] as Array<[string, Partial<VolumeServiceDeps>, RegExp]>)('when %s it refuses at the first step, before any code is used or shown', async (_n, patch, why) => {
    const fetch = vi.fn()
    const { svc, launch } = service({ ...patch, cloud: { now: () => 1, fetch } })
    await expect(svc.connect({ code: `eec1.${Buffer.from(CLOUD).toString('base64url')}.${'t'.repeat(43)}`, author })).rejects.toThrow(why)
    expect(fetch).not.toHaveBeenCalled()
    await expect(svc.recovery({ author })).rejects.toThrow(why)
    expect(launch).not.toHaveBeenCalled()
  })

  it('checks again at the last step, and the code shown before still works afterwards', async () => {
    let w: VolumeWaiting | null = null
    const { svc, launch } = service({ waiting: async () => w })
    const { recoveryCode } = await svc.recovery({ author })
    w = { for: 'backup', until: null, message: 'a backup is running' }
    expect((await svc.status()).waiting).toEqual(w)
    await expect(svc.encrypt({ recoveryCode, author })).rejects.toThrow(/backup is running/)
    expect(launch).not.toHaveBeenCalled()
    w = null
    await svc.encrypt({ recoveryCode, author })
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('knows when the watch after an update ends', () => {
    const at = { status: 'running', step: 'watching', updatedAt: '2026-12-08T10:18:27.000Z' } as const
    expect(watchEndsAt(at)).toBe('2026-12-08T10:48:27.000Z')
    expect([watchEndsAt(null), watchEndsAt({ ...at, step: 'installing' }), watchEndsAt({ ...at, status: 'succeeded' })]).toEqual([null, null, null])
  })

  it('never reconnects an encrypted or a hosted server', async () => {
    const code = `eec1.${Buffer.from(CLOUD).toString('base64url')}.${'t'.repeat(43)}`
    await expect(service({}, config({ state: 'encrypted' })).svc.connect({ code, author })).rejects.toThrow(/already encrypted/)
    await expect(service({ managed: async () => true }).svc.connect({ code, author })).rejects.toThrow(/hosting provider/)
  })
})
