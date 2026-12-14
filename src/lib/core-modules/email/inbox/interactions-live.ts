import type { InteractionsBackfill } from '$lib/server/interactions/types'
import { dbInboxStore } from './db-store'
import { EMAIL_LEDGER_MODULE, mailReporter, type MailLedger, type MailReporter } from './interactions'

/**
 * Live wiring of the inbox's reports to the interaction ledger: the inbox tables over the app pool,
 * the members' own account addresses (what makes a mail internal), and the core's ledger bound to
 * module `email`. Everything is imported when first used.
 */

const ledger: MailLedger = {
  report: async (reports, options) => (await import('$lib/server/interactions/live')).liveInteractions().report(EMAIL_LEDGER_MODULE, reports, options),
  withdraw: async (ids) => (await import('$lib/server/interactions/live')).liveInteractions().withdraw(EMAIL_LEDGER_MODULE, ids),
  isOptedOut: async (userId) => (await import('$lib/server/interactions/live')).liveInteractions().isOptedOut(userId),
}

/** Every production account's address (members and co-workers; harness accounts left out, as the inbox's members). */
async function memberAddresses(): Promise<string[]> {
  const [{ eq }, { authDb }, { user }] = await Promise.all([
    import('drizzle-orm'),
    import('$lib/server/db/auth-db'),
    import('$lib/server/db/auth.schema'),
  ])
  const rows = await authDb.select({ email: user.email }).from(user).where(eq(user.accountKind, 'production'))
  return rows.map((r) => r.email)
}

let reporter: Promise<MailReporter> | null = null

/** The process's mail reporter. */
export function liveMailReporter(): Promise<MailReporter> {
  reporter ??= (async () => {
    const { appSql, createScopedDrizzle } = await import('$lib/server/db')
    return mailReporter({ store: dbInboxStore(createScopedDrizzle(appSql)), memberAddresses, ledger })
  })().catch((err) => {
    reporter = null
    throw err
  })
  return reporter
}

/** The reporter for reportingInboxStore: resolved at the first report, so wrapping a store touches nothing. */
export const lazyMailReporter: Pick<MailReporter, 'reportMail' | 'withdrawMail'> = {
  reportMail: async (mails) => (await liveMailReporter()).reportMail(mails),
  withdrawMail: async (ids) => (await liveMailReporter()).withdrawMail(ids),
}

/** Email's part of interactions.backfill (run by $lib/server/interactions/live). */
export const emailInteractionsBackfill: InteractionsBackfill = async (scope) => (await liveMailReporter()).backfill(scope)
