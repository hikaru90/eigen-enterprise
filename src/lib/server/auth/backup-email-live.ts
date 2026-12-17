import type { BackupEmailDeps, BackupEmailStore } from './backup-email'
import { eq, sql } from 'drizzle-orm'
import { authDb } from '$lib/server/db/auth-db'
import { user, userBackupEmail } from '$lib/server/db/auth.schema'

/** The backup address rows (user_backup_email, 0217) on the auth pool — like the account they belong to. */
export const dbBackupEmailStore: BackupEmailStore = {
  async get(userId) {
    const [r] = await authDb.select().from(userBackupEmail).where(eq(userBackupEmail.userId, userId)).limit(1)
    return r
      ? {
          userId: r.userId,
          email: r.email,
          verifiedAt: r.verifiedAt,
          codeHash: r.codeHash,
          codeExpiresAt: r.codeExpiresAt,
          codeAttempts: r.codeAttempts,
          codeSentAt: r.codeSentAt,
        }
      : null
  },
  async put(row) {
    const values = { ...row, updatedAt: new Date() }
    await authDb.insert(userBackupEmail).values(values).onConflictDoUpdate({ target: userBackupEmail.userId, set: values })
  },
  async remove(userId) {
    await authDb.delete(userBackupEmail).where(eq(userBackupEmail.userId, userId))
  },
}

/** The live deps: the auth DB and the company mail (unconfigured mail fails loud, no code is "sent"). */
export async function backupEmailDeps(): Promise<BackupEmailDeps> {
  const { companyMail } = await import('$lib/server/mail')
  return {
    store: dbBackupEmailStore,
    async primaryEmailOf(userId) {
      const [r] = await authDb.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1)
      return r?.email ?? null
    },
    async userIdByEmail(email) {
      const [r] = await authDb
        .select({ id: user.id })
        .from(user)
        .where(eq(sql`lower(${user.email})`, email.toLowerCase()))
        .limit(1)
      return r?.id ?? null
    },
    localeOf: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
    async send(mail) {
      const m = companyMail()
      if (!(await m.isConfigured())) {
        const { m: msg } = await import('$lib/paraglide/messages.js')
        throw new Error(msg.backup_email_err_no_mail())
      }
      await m.send(mail)
    },
  }
}
