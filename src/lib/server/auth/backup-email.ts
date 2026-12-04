import { createHash, randomInt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

/**
 * A person's backup (recovery) email address (Contribute 979cad5c). If the main
 * mailbox is out of reach, the sign-in code can go to this address instead —
 * but only once it is verified by a 6-digit code sent to it. Setting a new
 * address starts over: until that one is verified there is no backup address.
 *
 * The code is stored as a sha-256 hash, lives 10 minutes, allows 5 tries, and
 * a new code goes out at most once a minute (like the sign-in code's limits).
 */

export const BACKUP_CODE_TTL_MS = 10 * 60_000
export const BACKUP_CODE_TRIES = 5
export const BACKUP_CODE_INTERVAL_MS = 60_000

export type BackupEmailCode =
  | 'invalid'
  | 'too_soon'
  | 'nothing_pending'
  | 'wrong_code'
  | 'expired'
  | 'too_many_tries'
  | 'no_account'

export class BackupEmailError extends Error {
  constructor(
    readonly code: BackupEmailCode,
    message: string,
  ) {
    super(message)
    this.name = 'BackupEmailError'
  }
}

export type BackupEmailRow = {
  userId: string
  email: string
  verifiedAt: Date | null
  codeHash: string | null
  codeExpiresAt: Date | null
  codeAttempts: number
  codeSentAt: Date | null
}

export type BackupEmailStore = {
  get(userId: string): Promise<BackupEmailRow | null>
  /** Inserts or replaces the person's row. */
  put(row: BackupEmailRow): Promise<void>
  remove(userId: string): Promise<void>
}

export type BackupEmailMail = { to: string; subject: string; text: string; html: string }

export type BackupEmailDeps = {
  store: BackupEmailStore
  /** The account's main (sign-in) address; null = no such account. */
  primaryEmailOf(userId: string): Promise<string | null>
  /** The account whose main address this is (lower-cased); null = none. */
  userIdByEmail(email: string): Promise<string | null>
  send(mail: BackupEmailMail): Promise<void>
  now?: () => Date
  newCode?: () => string
}

/** What the person (and the tools) see: never the code. */
export type BackupEmailView = { email: string; verified: boolean }

const emailSchema = z.email('That is not an email address.')
const nowOf = (d: BackupEmailDeps) => d.now?.() ?? new Date()
const hash = (code: string) => createHash('sha256').update(code).digest('hex')
const view = (r: BackupEmailRow): BackupEmailView => ({ email: r.email, verified: r.verifiedAt !== null })

export async function getBackupEmail(d: BackupEmailDeps, userId: string): Promise<BackupEmailView | null> {
  const r = await d.store.get(userId)
  return r ? view(r) : null
}

export function backupCodeEmail(to: string, code: string): BackupEmailMail {
  const text =
    `Your Eigen Enterprise code to confirm this backup email address is ${code}.\n\n` +
    `It expires in 10 minutes. Once confirmed, sign-in codes can be sent here if you can't reach your main mailbox. ` +
    `If you didn't ask for it, ignore this email.`
  const html =
    `<p>Your Eigen Enterprise code to confirm this backup email address is</p>` +
    `<p style="font-size:28px;letter-spacing:6px;font-family:ui-monospace,monospace"><strong>${code}</strong></p>` +
    `<p>It expires in 10 minutes. Once confirmed, sign-in codes can be sent here if you can't reach your main mailbox. ` +
    `If you didn't ask for it, ignore this email.</p>`
  return { to, subject: `Confirm your backup email: ${code}`, text, html }
}

/** Sets (or replaces) the backup address and sends it a code to confirm it. */
export async function setBackupEmail(d: BackupEmailDeps, userId: string, rawEmail: string): Promise<BackupEmailView> {
  const parsed = emailSchema.safeParse(rawEmail.trim().toLowerCase())
  if (!parsed.success) throw new BackupEmailError('invalid', 'That is not an email address.')
  const email = parsed.data
  const primary = await d.primaryEmailOf(userId)
  if (primary === null) throw new BackupEmailError('no_account', 'This account no longer exists.')
  if (primary.trim().toLowerCase() === email) {
    throw new BackupEmailError('invalid', 'Pick a different address than the one you sign in with: the backup is for when that one is out of reach.')
  }
  const now = nowOf(d)
  const current = await d.store.get(userId)
  if (current?.codeSentAt && now.getTime() - current.codeSentAt.getTime() < BACKUP_CODE_INTERVAL_MS) {
    throw new BackupEmailError('too_soon', 'A code was just sent. Wait a minute before asking for a new one.')
  }
  const code = d.newCode?.() ?? String(randomInt(0, 1_000_000)).padStart(6, '0')
  const row: BackupEmailRow = {
    userId,
    email,
    verifiedAt: null,
    codeHash: hash(code),
    codeExpiresAt: new Date(now.getTime() + BACKUP_CODE_TTL_MS),
    codeAttempts: 0,
    codeSentAt: now,
  }
  await d.send(backupCodeEmail(email, code))
  await d.store.put(row)
  return view(row)
}

/** Confirms the backup address with the code sent to it. */
export async function verifyBackupEmail(d: BackupEmailDeps, userId: string, rawCode: string): Promise<BackupEmailView> {
  const r = await d.store.get(userId)
  if (!r || r.verifiedAt !== null || !r.codeHash || !r.codeExpiresAt) {
    throw new BackupEmailError('nothing_pending', 'There is no backup address waiting for a code. Add one first.')
  }
  if (r.codeAttempts >= BACKUP_CODE_TRIES) {
    throw new BackupEmailError('too_many_tries', 'Too many wrong codes. Send a new code and try again.')
  }
  if (nowOf(d).getTime() > r.codeExpiresAt.getTime()) {
    throw new BackupEmailError('expired', 'That code has expired. Send a new code.')
  }
  const given = Buffer.from(hash(rawCode.trim()))
  const stored = Buffer.from(r.codeHash)
  if (given.length !== stored.length || !timingSafeEqual(given, stored)) {
    await d.store.put({ ...r, codeAttempts: r.codeAttempts + 1 })
    throw new BackupEmailError('wrong_code', 'That code is not right. Check the mail sent to your backup address.')
  }
  const verified: BackupEmailRow = { ...r, verifiedAt: nowOf(d), codeHash: null, codeExpiresAt: null, codeAttempts: 0 }
  await d.store.put(verified)
  return view(verified)
}

export async function removeBackupEmail(d: BackupEmailDeps, userId: string): Promise<{ removed: true }> {
  await d.store.remove(userId)
  return { removed: true }
}

/**
 * Where a sign-in code for this main address may go instead: its verified
 * backup address, or null (no such account, none set, or not verified yet).
 * Callers never tell the person which of these it was.
 */
export async function backupAddressFor(d: Pick<BackupEmailDeps, 'store' | 'userIdByEmail'>, primaryEmail: string): Promise<string | null> {
  const userId = await d.userIdByEmail(primaryEmail.trim().toLowerCase())
  if (!userId) return null
  const r = await d.store.get(userId)
  return r && r.verifiedAt !== null ? r.email : null
}

/** In-memory store (tests). */
export function memoryBackupEmailStore(): BackupEmailStore & { rows: Map<string, BackupEmailRow> } {
  const rows = new Map<string, BackupEmailRow>()
  return {
    rows,
    async get(userId) {
      const r = rows.get(userId)
      return r ? { ...r } : null
    },
    async put(row) {
      rows.set(row.userId, { ...row })
    },
    async remove(userId) {
      rows.delete(userId)
    },
  }
}
