import { spawn } from 'node:child_process'
import { isIP } from 'node:net'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { applyRestore, restoreOnBox } from './backup/box.ts'
import { backupKeyFromBase64, backupKeyFromRecoveryCode } from './backup/crypto.ts'
import { S3Client, s3TargetSchema, type S3Target } from './backup/s3.ts'
import { BACKUP_SCOPE, storedConfigSchema } from './backup/service.ts'
import { runApply, SNAPSHOT_ID } from './backup/restore.ts'
import { fetchSnapshot, resolveSnapshot } from './backup/snapshot.ts'
import { runBrowserWorker } from './browser/worker.ts'
import { bootstrap, parseRtcPortsFlag, parseTrustedProxyFlag } from './bootstrap.ts'
import { CLAIM_HASH, CLAIM_TTL_DAYS, claimUrl } from './claim.ts'
import { CompanyRepo } from './company-repo.ts'
import { Ee, startControlServer } from './daemon.ts'
import { loadJournal } from './journal.ts'
import { PATHS } from './paths.ts'
import { renderLiveEnvFiles } from './reconcile.ts'
import { SecretStore } from './secret-store.ts'
import { HOSTNAME } from './spec.ts'
import { mustRun, RealSystem } from './system.ts'
import { boxUpgradeDeps, hostArch, RELEASES_URL, upgrade } from './upgrade.ts'
import { parseReleaseSource } from './release-source.ts'
import { runUpgradeApply } from './upgrade-job.ts'
import { boxTransactionDeps } from './box-tx.ts'
import { callEe, refusal } from './control-client.ts'
import { DEFAULT_WATCH } from './upgrade-watch.ts'
import type { UpgradeOutcome } from './upgrade.ts'
import { holdWatchdog, WATCHDOG_TICK_MS } from './watchdog.ts'
import { volumeCommand } from './volume/command.ts'
import { parseContributeHubFlag } from './contribute-hub.ts'
import { parseConnectRelayFlag } from './connect-relay.ts'
import { parseModuleHubFlag, parseModuleHubKeyFlags } from './hub-key.ts'

const USAGE = `ee — the company's init (plan/phase-substrate.md)

  ee bootstrap --release <tarball> --livekit-release <tarball> [--console-host <host>]
               [--acme-email <email>] [--node-ip <ip>]   (--node-ip: the public IP calls media
                                         reach this server on; required once, then kept)
               [--rtc-ports <tcp>,<udp>] [--trusted-proxy <IPv4 CIDR>] [--claim-hash <sha256>]
               [--release-source <install.sh --from>]   (where updates come from; install.sh passes it)
                                         (hosted boxes behind a shared-IP router; kept on re-runs,
                                          --claim-hash on the first install only)
               [--module-hub <origin>] [--module-hub-key <spki> (current, then backup)]
                                         (the module hub whose receipts this server trusts; root only,
                                          kept on re-runs; default: the official hub and its embedded keys)
  ee upgrade [--check] [--from <release-url>] [--node-ip <ip>] [--expect <release>]   (update over the
                                         air to the newest release; keeps everything, takes a safety copy
                                         first; --expect: only that release, e.g. eigenenterprise-0.5.19-<sha>;
                                         then watches it 30 min — --watch-minutes <n> — and rolls back if it fails)
  ee rollback [--to <release>] [--check]  (put the os release that ran before back live: no restore;
                                         refused below the downgrade floor; --check: say what it would do)
  ee upgrade-apply --job <id>           (run by ee-upgrade.service, which Settings → Updates starts through ee)
  ee claim-link                          (new private link to claim this server)
  ee owner-link                          (one-hour link that signs the owner back in: no passkey, no email yet)
  ee status
  ee reconcile
  ee domain add <host> [--workload os] [--role console|public|app]
  ee domain remove <host>
  ee domain http <host> on|off           (on: a website or app also answers unencrypted; off: redirect to https)
  ee certificate retry <host>            (Caddy retries that host's certificate now: graceful reload,
                                          ends an ACME backoff; status shows each host's certificate)
  ee secret set <workload> <NAME>        (value read from stdin)
  ee logs <workload>
  ee backup [--scheduled]                (take a snapshot now; the nightly timer passes --scheduled)
  ee backup status
  ee restore --snapshot <id|latest>      (asks for the company recovery code EE1-…; restores everything, then reconciles)
  ee restore --verify [--snapshot <id|latest>]   (download + decrypt + check, touches nothing)
      restore on a fresh server: --endpoint <url> --region <r> --bucket <b> [--prefix <p>]
      [--addressing path|virtual] --access-key-id <id>   (secret key asked on stdin)
      --backup-key-stdin   (the line after the S3 secret is the backup key itself, base64, instead of the
                            recovery code: a hosted company restored with the control plane's escrowed copy)

  ee managed enroll --control-plane <https origin> --token <enroll token>
                                         (hand this server to a hosting control plane; it then polls it)
  ee managed status

  ee volume status
  ee volume connect                      (one-time connection code from eCloud, read from stdin)
  ee volume recovery                     (show a new recovery code for the volume; it is kept nowhere)
  ee volume encrypt                      (recovery code on stdin; moves the server data onto an encrypted volume)
  ee volume unlock [--recovery]          (run by eevolume.service at boot; --recovery: eCloud is gone, open it
                                          with the recovery code from stdin)

  ee daemon        (run by ee.service)
  ee render-env    (run by ee-env.service at boot)
  ee restore-apply --snapshot <id>   (run by ee-restore.service, which Settings → Backups starts
                                      through ee after it verified and staged that snapshot)
`

const call = callEe

/** `--watch-minutes <n>`: the watch after the cut-over (a test box shortens it); 30 minutes otherwise. */
function watchLimits(raw: string | undefined) {
  if (raw === undefined) return DEFAULT_WATCH
  const minutes = Number(raw)
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) throw new Error(`--watch-minutes "${raw}" must be a number of minutes from 0 to 240`)
  return { ...DEFAULT_WATCH, durationMs: minutes * 60_000, queueStallMs: Math.min(DEFAULT_WATCH.queueStallMs, minutes * 60_000) }
}

async function print(p: Promise<{ status: number; data: unknown }>): Promise<void> {
  const { status, data } = await p
  console.log(JSON.stringify(data, null, 2))
  const reconcileError = (data as { reconcileError?: string | null } | null)?.reconcileError
  if (status >= 400 || reconcileError) process.exitCode = 1
}

async function readStdin(): Promise<string> {
  let s = ''
  for await (const chunk of process.stdin) s += String(chunk)
  return s.replace(/\r?\n$/, '')
}

/** Read answers line by line from stdin (a TTY prompt, or piped in a drill script). */
function lineReader(): { next(): Promise<string>; close(): void } {
  const rl = createInterface({ input: process.stdin })
  const it = rl[Symbol.asyncIterator]()
  return {
    async next() {
      const { value, done } = await it.next()
      if (done) throw new Error('stdin closed before an answer was given')
      return String(value).trim()
    },
    close: () => rl.close(),
  }
}

const who = () => `owner:${process.env.SUDO_USER ?? process.env.USER ?? 'root'}`

async function main(argv: string[]): Promise<void> {
  const [cmd, ...rest] = argv
  const sys = new RealSystem()

  switch (cmd) {
    case 'bootstrap': {
      const { values } = parseArgs({
        args: rest,
        options: {
          release: { type: 'string' },
          'livekit-release': { type: 'string' },
          'console-host': { type: 'string' },
          'acme-email': { type: 'string' },
          'node-ip': { type: 'string' },
          'contribute-hub': { type: 'string' },
          'connect-relay': { type: 'string' },
          'rtc-ports': { type: 'string' },
          'trusted-proxy': { type: 'string' },
          'claim-hash': { type: 'string' },
          'release-source': { type: 'string' },
          'module-hub': { type: 'string' },
          'module-hub-key': { type: 'string', multiple: true },
        },
      })
      if (!values.release) throw new Error('--release <tarball> is required')
      if (!values['livekit-release']) throw new Error('--livekit-release <tarball> is required (install.sh passes it)')
      if (values['node-ip'] && isIP(values['node-ip']) === 0) {
        throw new Error(`--node-ip "${values['node-ip']}" is not an IP address`)
      }
      // Check the flags up front, in plain words, before anything is installed.
      if (values['acme-email'] && !z.email().safeParse(values['acme-email']).success) {
        throw new Error(`--acme-email "${values['acme-email']}" is not a valid email address`)
      }
      if (values['console-host'] && !HOSTNAME.test(values['console-host'])) {
        throw new Error(`--console-host "${values['console-host']}" is not a valid host name (e.g. os.example.com)`)
      }
      const contributeHub = values['contribute-hub'] === undefined ? undefined : parseContributeHubFlag(values['contribute-hub'])
      const connectRelay = values['connect-relay'] === undefined ? undefined : parseConnectRelayFlag(values['connect-relay'])
      const rtcPorts = values['rtc-ports'] === undefined ? undefined : parseRtcPortsFlag(values['rtc-ports'])
      const trustedProxy = values['trusted-proxy'] === undefined ? undefined : parseTrustedProxyFlag(values['trusted-proxy'])
      if (values['claim-hash'] !== undefined && !CLAIM_HASH.test(values['claim-hash'])) {
        throw new Error('--claim-hash must be 64 lowercase hex characters (the SHA-256 of the claim token)')
      }
      const releaseSource = values['release-source'] === undefined ? undefined : parseReleaseSource(values['release-source'])
      // Root only (bootstrap refuses anyone else): the one way to change which hub's receipts ee trusts (hub-key.ts, D11).
      const moduleHub = {
        ...(values['module-hub'] !== undefined ? { origin: parseModuleHubFlag(values['module-hub']) } : {}),
        ...(values['module-hub-key'] !== undefined ? { keys: parseModuleHubKeyFlags(values['module-hub-key']) } : {}),
      }
      const { consoleHost, claimToken, claimIssuedElsewhere } = await bootstrap(sys, {
        release: values.release,
        livekitRelease: values['livekit-release'],
        ...(values['console-host'] ? { consoleHost: values['console-host'] } : {}),
        ...(values['acme-email'] ? { acmeEmail: values['acme-email'] } : {}),
        ...(values['node-ip'] ? { nodeIp: values['node-ip'] } : {}),
        ...(contributeHub ? { contributeHub } : {}),
        ...(connectRelay ? { connectRelay } : {}),
        ...(rtcPorts ? { rtcPorts } : {}),
        ...(trustedProxy ? { trustedProxy } : {}),
        ...(values['claim-hash'] !== undefined ? { claimHash: values['claim-hash'] } : {}),
        ...(releaseSource ? { releaseSource } : {}),
        moduleHub,
      })
      console.log('→ first deploy (health-gated; migrations run now, this takes a minute)')
      // This process switches slots beside the running daemon: its watchdog stays out of the way.
      await holdWatchdog(sys, 'install', process.pid, async () => {
        const ee = new Ee(sys, await SecretStore.open(sys))
        await ee.load()
        try {
          await ee.reconcile()
        } finally {
          // Always pick up the new ee: one app's failed deploy must never keep
          // the daemon on old code (its error is still reported after this).
          await sys.run('systemctl', ['restart', 'ee.service'])
        }
      })
      if (claimIssuedElsewhere) {
        console.log(
          `\n✓ Your company is running: https://${consoleHost}\n\n  Its claim link was issued by whoever set up this server — ask them for it.\n`,
        )
      } else if (claimToken) {
        console.log(`\n✓ Your company is running. Claim it — this private link makes you its owner:\n\n  ${claimUrl(consoleHost, claimToken)}\n\n  (works once, for ${CLAIM_TTL_DAYS} days; lost it? run: ee claim-link)\n`)
      } else {
        console.log(`\n✓ Your company is running: https://${consoleHost}\n`)
      }
      return
    }
    case 'upgrade': {
      const { values } = parseArgs({
        args: rest,
        options: {
          check: { type: 'boolean' },
          from: { type: 'string' },
          'node-ip': { type: 'string' },
          expect: { type: 'string' },
          'watch-minutes': { type: 'string' },
        },
      })
      if (process.getuid?.() !== 0) throw new Error('ee upgrade must run as root')
      if (values['node-ip'] && isIP(values['node-ip']) === 0) {
        throw new Error(`--node-ip "${values['node-ip']}" is not an IP address`)
      }
      // The CLI path has no job record: the outcome goes to the daemon, which journals it.
      let unrecorded: string | null = null
      const report = async (outcome: UpgradeOutcome) => {
        try {
          const { status, data } = await call('POST', '/v1/upgrade/outcome', { outcome })
          if (status >= 400) unrecorded = refusal(data, status)
        } catch (err) {
          unrecorded = (err as Error).message
        }
      }
      // The CLI update has no unit the daemon can see: it holds the watchdog for the install and the watch.
      const result = await holdWatchdog(sys, 'upgrade', process.pid, () => upgrade(
        boxUpgradeDeps(sys, {
          runLive: (cmd, args) =>
            new Promise((resolve, reject) => {
              spawn(cmd, args, { stdio: 'inherit' }).on('error', reject).on('exit', (code) => resolve(code ?? 1))
            }),
          log: (l) => console.log(l),
          tx: boxTransactionDeps({ sys, call, watchLimits: watchLimits(values['watch-minutes']) }),
        }),
        {
          from: values.from ?? RELEASES_URL,
          arch: hostArch(),
          check: values.check === true,
          ...(values['node-ip'] ? { nodeIp: values['node-ip'] } : {}),
          ...(values.expect !== undefined ? { expect: values.expect } : {}),
          onOutcome: report,
        },
      )).finally(() => {
        if (unrecorded) console.error(`✗ the outcome could not be written to ee's journal: ${unrecorded}`)
      })
      if (unrecorded) process.exitCode = 1
      if (values.check && result === 'available') console.log('  run `ee upgrade` to install it')
      return
    }
    case 'rollback': {
      // Put the os release that ran before back live (blue is still on disk; no restore).
      const { values } = parseArgs({ args: rest, options: { to: { type: 'string' }, check: { type: 'boolean' } } })
      if (values.check) return print(call('GET', '/v1/upgrade/rollback'))
      return print(call('POST', '/v1/upgrade/rollback', { author: who(), ...(values.to !== undefined ? { to: values.to } : {}) }))
    }
    case 'upgrade-apply': {
      // Settings → Updates (upgrade-job.ts): the daemon checked the release and recorded the job, then
      // started this as ee-upgrade.service, which outlives ee.service and the os workload restarting.
      const { values } = parseArgs({ args: rest, options: { job: { type: 'string' } } })
      if (!values.job || !/^[0-9a-f-]{36}$/.test(values.job)) throw new Error('--job <id> is required (Settings → Updates starts this)')
      if (process.getuid?.() !== 0) throw new Error('ee upgrade-apply must run as root')
      await runUpgradeApply(
        { readFile: (p) => sys.readFile(p), writeFile: (p, c, m) => sys.writeFile(p, c, m), stateFile: PATHS.upgradeState, now: () => new Date() },
        values.job,
        async (hooks, job) => {
          // Output lines are recorded in order; the upgrade's own calls are not awaited per line.
          let lines: Promise<void> = Promise.resolve()
          let lineError: unknown = null
          const line = (l: string) =>
            void (lines = lines.then(() => hooks.line(l)).catch((err: unknown) => void (lineError ??= err)))
          const result = await upgrade(
            boxUpgradeDeps(sys, {
              log: line,
              runLive: (cmd, args) =>
                new Promise((resolve, reject) => {
                  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
                  for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on('line', line)
                  child.on('error', reject).on('close', (code) => resolve(code ?? 1))
                }),
              tx: boxTransactionDeps({ sys, call, watchLimits: DEFAULT_WATCH }),
            }),
            {
              from: job.from,
              arch: hostArch(),
              check: false,
              expect: job.release,
              onStep: (step, detail) => hooks.step(step, step === 'safety-copy' ? detail : undefined),
              onOutcome: (o) => hooks.outcome(o),
            },
          )
          await lines
          if (lineError) throw lineError
          if (result !== 'upgraded') throw new Error(`nothing was changed: this server already runs ${job.release}`)
          // upgrade() checked that the company repo now names the release.
          return `${job.release}-linux-${hostArch()}.tar.gz`
        },
        (l) => console.log(l),
      )
      console.log('✓ updated')
      return
    }
    case 'daemon': {
      const ee = new Ee(sys, await SecretStore.open(sys))
      await ee.load()
      // Previews are never restored: whatever ran before this start is stopped and wiped.
      await ee.previews.wipe()
      await ee.browser.wipe()
      // Company modules' approved hosts (egress.ts): the daemon serves every egress socket.
      ee.serveEgress()
      await startControlServer(ee)
      console.log(`ee daemon listening on ${PATHS.controlSocket}`)
      const tick = async () => {
        try {
          await ee.reconcile()
        } catch (err) {
          console.error(`reconcile: ${(err as Error).message}`)
        }
      }
      await tick()
      setInterval(tick, 60_000)
      // The liveness watchdog (watchdog.ts): restarts a live slot that stopped answering its declared path.
      setInterval(() => {
        ee.watchdog.step().catch((err: unknown) => console.error(`watchdog: ${(err as Error).message}`))
      }, WATCHDOG_TICK_MS)
      setInterval(() => {
        ee.previews.sweep().catch((err: unknown) => console.error(`preview idle stop: ${(err as Error).message}`))
        ee.browser.sweep().catch((err: unknown) => console.error(`browser idle stop: ${(err as Error).message}`))
      }, 60_000)
      ee.fleet.start()
      return
    }
    // The program inside the co-workers' browser unit (browser/service.ts starts it; nobody types it).
    case 'browser-worker': {
      const { values } = parseArgs({ args: rest, options: { profile: { type: 'string' }, socket: { type: 'string' } } })
      if (!values.profile || !values.socket) throw new Error('browser-worker needs --profile and --socket')
      await runBrowserWorker(values.profile, values.socket)
      return
    }
    case 'managed': {
      const [verb, ...flags] = rest
      if (verb === 'status') return print(call('GET', '/v1/managed'))
      if (verb !== 'enroll') throw new Error(USAGE)
      const { values } = parseArgs({ args: flags, options: { 'control-plane': { type: 'string' }, token: { type: 'string' } } })
      if (!values['control-plane'] || !values.token) throw new Error('--control-plane <https origin> and --token <enroll token> are required')
      return print(call('POST', '/v1/managed/enroll', { controlPlane: values['control-plane'], token: values.token, author: who() }))
    }
    case 'volume':
      return volumeCommand(sys, rest, { call, print, who, readStdin })
    case 'render-env': {
      const secrets = await SecretStore.open(sys)
      const repo = new CompanyRepo(sys, PATHS.company)
      if (!(await repo.head())) return
      const n = await renderLiveEnvFiles(sys, await repo.read(), await loadJournal(sys), secrets.all())
      console.log(`rendered ${n} workload env file(s)`)
      return
    }
    case 'claim-link': {
      const { status, data } = await call('POST', '/v1/claim', { author: who() })
      if (status >= 400) return print(Promise.resolve({ status, data }))
      const d = data as { url: string; expiresAt: string; reconcileError: string | null }
      console.log(`\nClaim link (works once, until ${d.expiresAt}):\n\n  ${d.url}\n`)
      if (d.reconcileError) {
        console.error(`✗ the server could not apply it yet: ${d.reconcileError}`)
        process.exitCode = 1
      }
      return
    }
    case 'owner-link': {
      const { status, data } = await call('POST', '/v1/owner-link', { author: who() })
      if (status >= 400) return print(Promise.resolve({ status, data }))
      const d = data as { url: string; expiresAt: string; reconcileError: string | null }
      console.log(`\nOwner sign-in link (works once, until ${d.expiresAt}):\n\n  ${d.url}\n`)
      if (d.reconcileError) {
        console.error(`✗ the server could not apply it yet: ${d.reconcileError}`)
        process.exitCode = 1
      }
      return
    }
    case 'status':
      return print(call('GET', '/v1/status'))
    case 'reconcile':
      return print(call('POST', '/v1/reconcile'))
    case 'domain': {
      const [verb, host, ...flags] = rest
      if (!host) throw new Error(USAGE)
      if (verb === 'add') {
        const { values } = parseArgs({ args: flags, options: { workload: { type: 'string' }, role: { type: 'string' } } })
        return print(call('POST', '/v1/domains', { host, workload: values.workload ?? 'os', role: values.role ?? 'app', author: who() }))
      }
      if (verb === 'remove') return print(call('DELETE', '/v1/domains', { host, author: who() }))
      if (verb === 'http' && (flags[0] === 'on' || flags[0] === 'off')) {
        return print(call('POST', '/v1/domains/http', { host, allow: flags[0] === 'on', author: who() }))
      }
      throw new Error(USAGE)
    }
    case 'certificate': {
      const [verb, host] = rest
      if (verb !== 'retry' || !host) throw new Error(USAGE)
      return print(call('POST', '/v1/certificates/retry', { host, author: who() }))
    }
    case 'secret': {
      const [verb, workload, name] = rest
      if (verb !== 'set' || !workload || !name) throw new Error(USAGE)
      return print(call('POST', '/v1/secrets', { workload, name, value: await readStdin(), author: who() }))
    }
    case 'logs': {
      const [workload] = rest
      if (!workload) throw new Error(USAGE)
      const { data } = await call('GET', `/v1/logs?workload=${encodeURIComponent(workload)}`)
      console.log(((data as { lines?: string[] }).lines ?? [JSON.stringify(data)]).join('\n'))
      return
    }
    case 'backup': {
      if (rest[0] === 'status') return print(call('GET', '/v1/backups'))
      const { values } = parseArgs({ args: rest, options: { scheduled: { type: 'boolean' } } })
      const { status, data } = await call('POST', '/v1/backups/run', {
        author: values.scheduled ? 'ee-timer' : who(),
        trigger: values.scheduled ? 'scheduled' : 'manual',
        wait: true,
      })
      console.log(JSON.stringify(data, null, 2))
      const run = (data as { run?: { status?: string } } | null)?.run
      if (status >= 400 || (run && run.status !== 'succeeded')) process.exitCode = 1
      return
    }
    case 'restore': {
      const { values } = parseArgs({
        args: rest,
        options: {
          snapshot: { type: 'string' },
          verify: { type: 'boolean' },
          endpoint: { type: 'string' },
          region: { type: 'string' },
          bucket: { type: 'string' },
          prefix: { type: 'string' },
          addressing: { type: 'string' },
          'access-key-id': { type: 'string' },
          'backup-key-stdin': { type: 'boolean' },
        },
      })
      if (!values.verify && !values.snapshot) throw new Error('--snapshot <id|latest> is required (or --verify)')
      if (!values.verify && process.getuid?.() !== 0) throw new Error('ee restore must run as root')
      const ask = lineReader()
      let target: S3Target
      if (values.endpoint || values.bucket) {
        console.error('S3 secret access key:')
        target = s3TargetSchema.parse({
          endpoint: values.endpoint,
          region: values.region ?? 'us-east-1',
          bucket: values.bucket,
          prefix: values.prefix ?? '',
          addressing: values.addressing ?? 'path',
          accessKeyId: values['access-key-id'],
          secretAccessKey: await ask.next(),
        })
      } else {
        const raw = (await SecretStore.open(sys)).all()[BACKUP_SCOPE]?.['CONFIG']
        if (!raw) ask.close()
        if (!raw) throw new Error('backups are not set up on this server: pass --endpoint --region --bucket [--prefix] --access-key-id')
        target = storedConfigSchema.parse(JSON.parse(raw)).target
      }
      let key: Buffer
      if (values['backup-key-stdin']) {
        console.error('Backup key (base64):')
        key = backupKeyFromBase64(await ask.next())
      } else {
        console.error('Company recovery code (EE1-…):')
        key = backupKeyFromRecoveryCode(await ask.next())
      }
      ask.close()
      const s3 = new S3Client(target)
      const id = await resolveSnapshot(s3, values.snapshot ?? 'latest')
      if (values.verify) {
        console.log(`→ verifying snapshot ${id} (nothing is written)`)
        const m = await fetchSnapshot(s3, key, id, null, (l) => console.log(l))
        console.log(`✓ snapshot ${id} is complete and decrypts: ${m.files.length} file(s), ${m.blobs.length} Drive blob(s)`)
        return
      }
      await restoreOnBox(sys, s3, key, id, (l) => console.log(l))
      console.log(`✓ restored snapshot ${id}. ee is reconciling now: watch \`ee status\``)
      return
    }
    case 'restore-apply': {
      // The second half of a restore started in Settings → Backups (backup/restore.ts): the daemon
      // verified and staged the snapshot, then started this as ee-restore.service, which outlives
      // ee.service. No key here: the staged files are already decrypted and checked.
      const { values } = parseArgs({ args: rest, options: { snapshot: { type: 'string' } } })
      if (!values.snapshot || !SNAPSHOT_ID.test(values.snapshot)) throw new Error('--snapshot <id> (e.g. 20261103T031700Z) is required')
      if (process.getuid?.() !== 0) throw new Error('ee restore-apply must run as root')
      const id = values.snapshot
      await runApply(
        {
          readFile: (p) => sys.readFile(p),
          writeFile: (p, c, m) => sys.writeFile(p, c, m),
          stateFile: PATHS.restoreState,
          now: () => new Date(),
          startEe: async () => void (await mustRun(sys, 'systemctl', ['start', 'ee.service'])),
        },
        id,
        (progress) => applyRestore(sys, id, progress),
        (l) => console.log(l),
      )
      console.log(`✓ restored snapshot ${id}. ee is reconciling now`)
      return
    }
    default:
      process.stdout.write(USAGE)
      if (cmd && cmd !== 'help' && cmd !== '--help') process.exitCode = 2
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`✗ ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
