import type { SpamDecisionInput } from '../decision-kinds'
import type { SpamDeps, SpamOutcome } from './spam'
import { emailMailSpam } from '../decision-kinds'
import { dbInboxStore } from './db-store'
import { reportingInboxStore } from './interactions'
import { lazyMailReporter } from './interactions-live'
import { runSpamJob } from './spam'

/**
 * Live wiring of the spam sorter, and nothing else: no queue, no push, no reading ahead, no chat
 * model (those follow a kept mail in arrival-live.ts). spam-sort-only.spec.ts holds this file's
 * imports to a fixed list.
 */

async function decide(payer: string, about: string | null, input: SpamDecisionInput) {
  const [{ decide: decideKind }, { onCompanyProvider }] = await Promise.all([
    import('$lib/server/decisions/decide'),
    import('$lib/server/llm/company-provider'),
  ])
  const r = await onCompanyProvider(() => decideKind(emailMailSpam, input, { requestedBy: payer, subjectUserId: about, judge: { none: true } }))
  if (r.outcome !== 'decided') throw new Error(`${emailMailSpam.id} gave no decision (${r.outcome})`)
  if (r.confidence === null) throw new Error(`${emailMailSpam.id} decided without a confidence (${r.source})`)
  return { choice: r.choice, confidence: r.confidence }
}

export async function liveSpamDeps(): Promise<SpamDeps> {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  // Through the interaction ledger's reporter, as every move: a mail sorted into Spam leaves the ledger.
  const all = reportingInboxStore(dbInboxStore(createScopedDrizzle(appSql)), lazyMailReporter)
  return {
    // The four reads and the one write, by name: the rest of the store is never handed over.
    store: {
      getMessage: (id) => all.getMessage(id),
      getMailbox: (id) => all.getMailbox(id),
      listAddresses: () => all.listAddresses(),
      threadMessages: (mailboxId, threadId) => all.threadMessages(mailboxId, threadId),
      sortToSpam: (id) => all.sortToSpam(id),
    },
    decide,
  }
}

/** One queued sort (the job's payload as queued). */
export async function sortArrivedMail(job: { userId: string; payload: Record<string, unknown> }): Promise<SpamOutcome | 'no_provider'> {
  return runSpamJob(await liveSpamDeps(), job)
}
