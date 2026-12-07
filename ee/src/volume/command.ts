import { parseArgs } from 'node:util'
import { EE_NODE } from '../backup/box.ts'
import { loadJournal } from '../journal.ts'
import type { System } from '../system.ts'
import { mustRun } from '../system.ts'
import { watchdogTargets, type ContractCache } from '../watchdog.ts'
import { fetchVolumeKey } from './cloud.ts'
import { VOLUME, VOLUME_UNIT } from './layout.ts'
import { move } from './move.ts'
import { runJob } from './service.ts'
import { closeVolume, normalizeRecoveryCode, openVolume, readConfig, realSwap, unlock, wipePlain } from './volume.ts'

type Cli = {
  call(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown }>
  print(p: Promise<{ status: number; data: unknown }>): Promise<void>
  who(): string
  readStdin(): Promise<string>
}

async function keyFromCloud(sys: System, reason: 'encrypt' | 'boot'): Promise<string> {
  const c = await readConfig(sys)
  const privateKey = await sys.readFile(VOLUME.serverKey)
  if (!c || privateKey === null) throw new Error('this server is not connected to eCloud')
  return fetchVolumeKey({ fetch, now: () => Date.now() }, { cloud: c.cloud, serverId: c.serverId, privateKey, reason })
}

/** Every live workload that declares a health path answers on it. */
async function unhealthy(sys: System): Promise<string | null> {
  const cache: ContractCache = new Map()
  const { targets, errors } = await watchdogTargets(sys, await loadJournal(sys), cache)
  if (errors.length) return errors.join('; ')
  if (!targets.some((t) => t.workload === 'os')) return 'the app (os) has no live slot to check'
  for (const t of targets) if (!(await sys.httpOk(t.port, t.path, 5_000))) return `${t.workload} does not answer on port ${t.port} yet`
  return null
}

export async function volumeCommand(sys: System, argv: string[], cli: Cli): Promise<void> {
  const [verb, ...rest] = argv
  const log = (l: string) => console.log(l)
  const root = () => {
    if (process.getuid?.() !== 0) throw new Error(`ee volume ${verb} must run as root`)
  }
  switch (verb) {
    case 'status':
      return cli.print(cli.call('GET', '/v1/volume'))
    case 'connect':
      return cli.print(cli.call('POST', '/v1/volume/connect', { code: await cli.readStdin(), author: cli.who() }))
    case 'recovery':
      return cli.print(cli.call('POST', '/v1/volume/recovery', { author: cli.who() }))
    case 'encrypt': {
      const { values } = parseArgs({ args: rest, options: { job: { type: 'string' } } })
      if (!values.job) return cli.print(cli.call('POST', '/v1/volume/encrypt', { recoveryCode: await cli.readStdin(), author: cli.who() }))
      root()
      return runJob(sys, values.job, (h) => move({ sys, swap: realSwap, node: EE_NODE, key: () => keyFromCloud(sys, 'encrypt'), unhealthy: () => unhealthy(sys), ...h }))
    }
    case 'unlock': {
      root()
      const { values } = parseArgs({ args: rest, options: { recovery: { type: 'boolean' } } })
      if (values.recovery) {
        // The boot unit is waiting for eCloud: open the volume under it, and it goes on by itself.
        await openVolume(sys, normalizeRecoveryCode(await cli.readStdin()))
        log(`✓ opened; ${VOLUME_UNIT} mounts it and the services start`)
        return void (await mustRun(sys, 'systemctl', ['start', '--no-block', VOLUME_UNIT]))
      }
      const r = await unlock({ sys, swap: realSwap, key: () => keyFromCloud(sys, 'boot'), log })
      return log(r === 'opened' ? '✓ the encrypted data volume is open' : '✓ the server runs on its unencrypted folders as before')
    }
    case 'lock': {
      root()
      const c = await readConfig(sys)
      return c ? closeVolume(sys, c.folders) : undefined
    }
    case 'wipe':
      root()
      return wipePlain(sys, log)
    default:
      throw new Error('ee volume status | connect | recovery | encrypt | unlock [--recovery]')
  }
}
