import type { ArrivedMail } from './ingest'
import type { TriageDeps } from './triage'
import { emailMailAction, emailMailReply, type MailDecisionInput } from '../decision-kinds'
import { dbInboxStore } from './db-store'
import { dbDraftStore } from './draft-store'
import { EMAIL_MAIL_TRIAGE_JOB, queueTriage, runTriageJob } from './triage'
import { dbTriageStore } from './triage-store'

/**
 * Live wiring for reading arrived mail ahead. Deliberately not ./live.ts: that one also wires
 * sending, and nothing reachable from here may (never-sends.spec.ts).
 */

/** One quick queue insert per stored Inbox mail (at arrival, or once the spam sort kept it: arrival-live.ts). */
export async function queueMailTriage(mail: ArrivedMail): Promise<void> {
  const [{ enqueueUserJob }, { companyOwnerId }] = await Promise.all([
    import('$lib/server/job-queue/enqueue'),
    import('$lib/server/llm/company-provider'),
  ])
  await queueTriage(
    {
      companyOwner: companyOwnerId,
      enqueue: async (job) => {
        await enqueueUserJob({ ...job, jobType: EMAIL_MAIL_TRIAGE_JOB, runAfter: new Date() })
      },
    },
    mail,
  )
}

async function ask<C extends string>(
  kind: import('$lib/server/decisions/kind').DecisionKind<MailDecisionInput, C>,
  payer: string,
  about: string | null,
  input: MailDecisionInput,
): Promise<C> {
  const [{ decide }, { onCompanyProvider }] = await Promise.all([
    import('$lib/server/decisions/decide'),
    import('$lib/server/llm/company-provider'),
  ])
  const r = await onCompanyProvider(() => decide(kind, input, { requestedBy: payer, subjectUserId: about, judge: { none: true } }))
  if (r.outcome !== 'decided') throw new Error(`${kind.id} gave no decision (${r.outcome})`)
  return r.choice
}

export async function liveTriageDeps(): Promise<TriageDeps> {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  const db = createScopedDrizzle(appSql)
  return {
    store: dbInboxStore(db),
    triage: dbTriageStore(db),
    drafts: dbDraftStore(db),
    knowledge: async (payer, query) => {
      const [{ getDb }, { createThoughtEmbedding }, { onCompanyProvider }, { companyKnowledge }, { liveBrainPrivacy }] = await Promise.all([
        import('$lib/server/db'),
        import('$lib/server/llm/embedding'),
        import('$lib/server/llm/company-provider'),
        import('./company-knowledge'),
        import('$lib/server/privacy'),
      ])
      // Privacy mode: the reply leaves the company, so it is masked for no viewer.
      const privacy = await liveBrainPrivacy(null)
      return onCompanyProvider(() => companyKnowledge(getDb(), query, (q) => createThoughtEmbedding(payer, q, 'brain.wiki_embedding'), privacy))
    },
    senderName: async (box) => {
      if (box.displayName) return box.displayName
      // As ./send.ts: a personal mailbox is signed with its member's name, a shared one with its address.
      if (box.kind === 'personal' && box.ownerUserId !== null) {
        const [{ eq }, { authDb }, { user }] = await Promise.all([
          import('drizzle-orm'),
          import('$lib/server/db/auth-db'),
          import('$lib/server/db/auth.schema'),
        ])
        const [member] = await authDb.select({ name: user.name }).from(user).where(eq(user.id, box.ownerUserId)).limit(1)
        if (member?.name.trim()) return member.name.trim()
      }
      const primary = (await dbInboxStore(db).listAddresses()).find((a) => a.mailboxId === box.id && a.primary)
      if (!primary) throw new Error(`mailbox ${box.id} has no primary address`)
      return primary.address
    },
    asksForAction: async (payer, about, input) => (await ask(emailMailAction, payer, about, input)) === 'act',
    asksForReply: async (payer, about, input) => (await ask(emailMailReply, payer, about, input)) === 'reply',
    chat: async ({ userId, messages, task }) => {
      const [{ llmChatCompletion }, { onCompanyProvider }] = await Promise.all([
        import('$lib/server/llm/llm-client'),
        import('$lib/server/llm/company-provider'),
      ])
      // No tools, and the mail's text is never logged or analysed.
      return onCompanyProvider(() =>
        llmChatCompletion({ userId, messages, task, temperature: 0, responseFormat: 'json_object', contentOrigin: 'memory' }),
      )
    },
    language: async (box, payer) => {
      const { dbLanguageStore, memberUiLocale } = await import('$lib/server/members/language-db')
      if (box.ownerUserId !== null) return memberUiLocale(box.ownerUserId)
      return (await dbLanguageStore.getCompany()) ?? memberUiLocale(payer)
    },
  }
}

/** The job queue's handler for email_mail_triage. */
export async function processMailTriageJob(job: { userId: string; payload: Record<string, unknown> }): Promise<void> {
  await runTriageJob(await liveTriageDeps(), job)
}
