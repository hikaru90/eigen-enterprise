import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { newBoxKey } from '../fleet/protocol.ts'
import type { System } from '../system.ts'
import { CloudError, connectServer, parseConnectCode, type CloudDeps } from './cloud.ts'
import { VOLUME } from './layout.ts'
import { MOVE_STEPS, type MoveStep } from './move.ts'
import { newRecoveryCode, normalizeRecoveryCode, readConfig, writeConfig } from './volume.ts'

/**
 * Settings → Encryption → Encrypt server data, the daemon's side:
 *
 *   GET  /v1/volume           { state, cloud, encryptedAt, wipedAt, job, backup, waiting }
 *   POST /v1/volume/connect   { code, author }          one-time code from eCloud
 *   POST /v1/volume/recovery  { author } → { recoveryCode }   shown once, kept nowhere
 *   POST /v1/volume/encrypt   { recoveryCode, author } → 202 { job }
 *
 * The move itself runs in eevolume-encrypt.service (move.ts), which outlives ee and the app.
 */
const jobSchema = z.object({
  id: z.uuid(),
  author: z.string(),
  status: z.enum(['running', 'succeeded', 'failed']),
  step: z.enum(['handover', ...MOVE_STEPS]),
  startedAt: z.string(),
  updatedAt: z.string(),
  endedAt: z.string().nullable(),
  error: z.string().nullable(),
  log: z.array(z.string()),
  /** The end is in ee's journal. */
  announced: z.boolean(),
})
export type VolumeJob = z.infer<typeof jobSchema>

export const recoveryHandover = `${VOLUME.keyDir}/recovery-code`
const MAX_BACKUP_AGE_MS = 26 * 60 * 60_000

export class VolumeError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function readJob(sys: Pick<System, 'readFile'>): Promise<VolumeJob | null> {
  const raw = await sys.readFile(VOLUME.job)
  return raw === null ? null : jobSchema.parse(JSON.parse(raw))
}
const writeJob = (sys: Pick<System, 'writeFile'>, j: VolumeJob) => sys.writeFile(VOLUME.job, JSON.stringify(j, null, 2) + '\n', 0o600)

/** What the encryption waits for. `until` when the end is known: an update watches itself for a fixed time. */
export type VolumeWaiting = { for: 'update' | 'backup' | 'restore'; until: string | null; message: string }

export type VolumeServiceDeps = {
  sys: System
  cloud: CloudDeps
  /** The name eCloud shows for this server (its console address). */
  serverName(): Promise<string>
  managed(): Promise<boolean>
  /** When the newest complete backup was taken; null without one. */
  lastBackupAt(): Promise<string | null>
  /** What must finish before anything may start, or null. */
  waiting(): Promise<VolumeWaiting | null>
  launch(jobId: string): Promise<void>
  unitActive(): Promise<boolean>
  emit(type: string, message: string, data: Record<string, unknown>): Promise<void>
}

const author = z.string().min(1).max(64)
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export class VolumeService {
  private claimed = false
  /** Hash of the code handed out last: only a code this server made opens the volume. */
  private issued: string | null = null
  constructor(private readonly d: VolumeServiceDeps) {}

  async status() {
    const [c, job, lastBackupAt] = [await readConfig(this.d.sys), await this.job(), await this.d.lastBackupAt()]
    return {
      state: c?.state ?? ('none' as const),
      cloud: c?.cloud ?? null,
      encryptedAt: c?.encryptedAt ?? null,
      wipedAt: c?.wipedAt ?? null,
      managed: await this.d.managed(),
      backup: { lastAt: lastBackupAt, fresh: this.fresh(lastBackupAt) },
      /** Set: none of the three steps may start yet. The page says so before the first one. */
      waiting: await this.d.waiting(),
      job,
    }
  }

  /** Every step asks this first, so nobody handles codes for a move that can't start. */
  private async assertCanStart(): Promise<void> {
    const w = await this.d.waiting()
    if (w) throw new VolumeError(409, w.message)
    if (!this.fresh(await this.d.lastBackupAt())) throw new VolumeError(409, 'the last backup is older than a day, or there is none; run one first (Settings → Backups)')
  }

  private fresh(at: string | null): boolean {
    return at !== null && this.d.sys.now().getTime() - Date.parse(at) < MAX_BACKUP_AGE_MS
  }

  /** The last move; a unit that died is settled, and the end is journalled once. */
  async job(): Promise<VolumeJob | null> {
    let j = await readJob(this.d.sys)
    if (!j || this.claimed) return j
    if (j.status === 'running' && !(await this.d.unitActive())) {
      j = (await readJob(this.d.sys))!
      if (j.status === 'running') {
        const at = this.d.sys.now().toISOString()
        const state = (await readConfig(this.d.sys))?.state
        // Encrypted is written before the last, harmless steps; anything earlier was put back.
        j =
          state === 'encrypted'
            ? { ...j, status: 'succeeded', step: 'done', endedAt: at, updatedAt: at }
            : { ...j, status: 'failed', error: 'the server went down during the move. Nothing was encrypted, it runs as before', endedAt: at, updatedAt: at }
        await writeJob(this.d.sys, j)
      }
    }
    if (j.status !== 'running' && !j.announced) {
      if (j.status === 'succeeded') await this.d.emit('volume.encrypted', 'the server data is encrypted', { jobId: j.id, author: j.author })
      else await this.d.emit('volume.encrypt_failed', `encrypting the server data failed: ${j.error}`, { jobId: j.id, author: j.author })
      j = { ...j, announced: true }
      await writeJob(this.d.sys, j)
    }
    return j
  }

  async connect(raw: unknown): Promise<{ cloud: string }> {
    const i = z.object({ code: z.string().min(1).max(600), author }).strict().parse(raw)
    if (await this.d.managed()) throw new VolumeError(409, 'the hosting provider encrypts this server; there is nothing to set up here')
    const c = await readConfig(this.d.sys)
    if (c && c.state !== 'connected') throw new VolumeError(409, 'this server is already encrypted')
    if ((await this.job())?.status === 'running') throw new VolumeError(409, 'the server data is being encrypted')
    await this.assertCanStart()
    const { cloud, token } = parseConnectCode(i.code)
    const key = newBoxKey()
    const { serverId } = await connectServer(this.d.cloud, { cloud, token, publicKey: key.publicKey, name: await this.d.serverName() })
    await this.d.sys.writeFile(VOLUME.serverKey, key.privateKey, 0o600)
    await writeConfig(this.d.sys, { version: 1, state: 'connected', cloud, serverId, folders: [], encryptedAt: null, wipedAt: null })
    await this.d.emit('volume.connected', `this server keeps its encryption key at ${cloud}`, { author: i.author })
    return { cloud }
  }

  async recovery(raw: unknown): Promise<{ recoveryCode: string }> {
    z.object({ author }).strict().parse(raw)
    if ((await readConfig(this.d.sys))?.state !== 'connected') throw new VolumeError(409, 'connect this server to eCloud first')
    if ((await this.job())?.status === 'running') throw new VolumeError(409, 'the server data is being encrypted')
    await this.assertCanStart()
    const recoveryCode = newRecoveryCode()
    this.issued = sha(recoveryCode)
    return { recoveryCode }
  }

  async encrypt(raw: unknown): Promise<{ job: VolumeJob }> {
    const i = z.object({ recoveryCode: z.string().min(1).max(100), author }).strict().parse(raw)
    if (this.claimed || (await this.job())?.status === 'running') throw new VolumeError(409, 'the server data is being encrypted')
    if (this.claimed) throw new VolumeError(409, 'the server data is being encrypted')
    this.claimed = true
    try {
      if ((await readConfig(this.d.sys))?.state !== 'connected') throw new VolumeError(409, 'connect this server to eCloud first; an encrypted server stays encrypted')
      let code: string
      try {
        code = normalizeRecoveryCode(i.recoveryCode)
      } catch (err) {
        throw new VolumeError(400, (err as Error).message)
      }
      if (this.issued === null || sha(code) !== this.issued) throw new VolumeError(409, 'that is not the recovery code this server showed last; show a new one')
      await this.assertCanStart()
      const now = this.d.sys.now().toISOString()
      const job: VolumeJob = { id: randomUUID(), author: i.author, status: 'running', step: 'handover', startedAt: now, updatedAt: now, endedAt: null, error: null, log: [], announced: false }
      await this.d.sys.mkdirp(VOLUME.keyDir, 0o700)
      await this.d.sys.writeFile(recoveryHandover, code, 0o600)
      await writeJob(this.d.sys, job)
      try {
        await this.d.launch(job.id)
      } catch (err) {
        await this.d.sys.remove(recoveryHandover)
        const error = `could not start: ${(err as Error).message}. Nothing was changed`
        await writeJob(this.d.sys, { ...job, status: 'failed', error, endedAt: now })
        throw new VolumeError(500, error)
      }
      this.issued = null
      await this.d.emit('volume.encrypt_started', `encrypting the server data, started by ${i.author}`, { jobId: job.id })
      return { job }
    } finally {
      this.claimed = false
    }
  }
}

export async function volumeRoute(svc: VolumeService, route: string, body: () => Promise<unknown>): Promise<{ status: number; data: unknown } | null> {
  try {
    if (route === 'GET /v1/volume') return { status: 200, data: await svc.status() }
    if (route === 'POST /v1/volume/connect') return { status: 200, data: await svc.connect(await body()) }
    if (route === 'POST /v1/volume/recovery') return { status: 200, data: await svc.recovery(await body()) }
    if (route === 'POST /v1/volume/encrypt') return { status: 202, data: await svc.encrypt(await body()) }
    return null
  } catch (err) {
    const fail = (status: number, message: string) => ({ status, data: { type: 'urn:ee:volume', title: message, detail: message } })
    if (err instanceof VolumeError) return fail(err.status, err.message)
    if (err instanceof CloudError) return fail(err.kind === 'refused' ? 409 : 502, err.message)
    if (err instanceof z.ZodError) return { status: 400, data: { type: 'urn:ee:invalid_input', title: 'invalid input', detail: err.message } }
    throw err
  }
}

/** The unit's side: only a job the daemon handed over runs, and every step is on disk before it starts. */
export async function runJob(
  sys: System,
  jobId: string,
  run: (h: { recoveryCode: string; step(s: MoveStep): Promise<void>; log(l: string): void }) => Promise<void>,
): Promise<void> {
  const job = await readJob(sys)
  const recoveryCode = await sys.readFile(recoveryHandover)
  if (!job || job.id !== jobId || job.status !== 'running' || job.step !== 'handover' || recoveryCode === null) {
    throw new Error(`no encryption job ${jobId} is waiting (Settings → Encryption starts it)`)
  }
  await sys.remove(recoveryHandover)
  const save = (patch: Partial<VolumeJob>) => writeJob(sys, Object.assign(job, patch, { updatedAt: sys.now().toISOString() }))
  const log = (l: string) => {
    console.log(l)
    job.log = [...job.log, l].slice(-200)
  }
  try {
    await run({ recoveryCode, log, step: (step) => save({ step }) })
    await save({ status: 'succeeded', step: 'done', endedAt: sys.now().toISOString() })
  } catch (err) {
    // The volume may already be live (only the wipe failed): then the data is encrypted and the boot unit repeats the wipe.
    const live = (await readConfig(sys))?.state === 'encrypted'
    log(`✗ ${(err as Error).message}`)
    await save({ status: live ? 'succeeded' : 'failed', error: (err as Error).message, endedAt: sys.now().toISOString() })
    if (!live) throw err
  }
}
