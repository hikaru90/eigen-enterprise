import type { ArrivedMail, StoredMail } from './ingest'
import { announceSharedMail } from './shared-mail-event'
import { EMAIL_MAIL_SPAM_JOB, queueSpamSort } from './spam'
import { sortArrivedMail } from './spam-live'
import { queueMailTriage } from './triage-live'

/**
 * What the inbox does with a stored mail. When its mailbox sorts spam, the sort runs first and the
 * push and the reading ahead follow only a mail it kept: spam never rings anyone's phone, and no AI
 * reads it ahead or prepares a reply to it. When the mailbox doesn't sort spam, both run at once.
 *
 * The sorter's only answer that reaches here is its outcome (spam, kept, not read); nothing it read
 * or the decision model said is passed on.
 */

/** The ingest's hook (live.ts inboundDeps). */
export async function mailArrived(mail: StoredMail): Promise<void> {
  const [{ enqueueUserJob }, { companyOwnerId }] = await Promise.all([
    import('$lib/server/job-queue/enqueue'),
    import('$lib/server/llm/company-provider'),
  ])
  const queued = await queueSpamSort(
    {
      companyOwner: companyOwnerId,
      enqueue: async (job) => {
        await enqueueUserJob({ ...job, jobType: EMAIL_MAIL_SPAM_JOB, runAfter: new Date() })
      },
    },
    mail,
  )
  if (!queued) return afterKept(mail)
  // Sorted now, not at the queue's next tick: a real mail's push waits for its sort.
  void import('$lib/server/job-queue/drain')
    .then(({ drainUserJobQueue }) => drainUserJobQueue({ userId: queued.payer, limit: 1 }))
    .catch((err) => console.error('[email] draining the spam sort at arrival failed; the queue’s tick sorts it', { messageId: mail.messageId, error: err instanceof Error ? err.message : String(err) }))
}

/** `email.shared_mail_received` on the kernel's event log. */
async function announceKept(mail: ArrivedMail): Promise<void> {
  await announceSharedMail(
    {
      threadOf: async (id) => {
        const { inboxDeps } = await import('./live')
        return (await (await inboxDeps()).store.getMessage(id))?.threadId ?? null
      },
      emit: async (payload) => {
        const [{ appKernel }, { emitKernelEvent }, { moduleSource }] = await Promise.all([
          import('$lib/server/boot'),
          import('$lib/kernel/events'),
          import('$lib/kernel/cloudevents'),
        ])
        await emitKernelEvent((await appKernel()).eventSink, { type: 'email.shared_mail_received', source: moduleSource('email'), payload })
      },
    },
    mail,
  )
}

/** Push, reading ahead and the shared mailbox's event, each whatever happens to the others; the first failure is reported. */
async function afterKept(mail: ArrivedMail): Promise<void> {
  const { pushNewMail } = await import('./new-mail-notice-live')
  const failed = (await Promise.allSettled([queueMailTriage(mail), pushNewMail(mail), announceKept(mail)])).filter((r) => r.status === 'rejected')
  if (failed[0]) throw failed[0].reason
}

/**
 * The job queue's handler for email_mail_spam. A failed sort throws (the queue retries it). Once it
 * sorted, a failed push or queueing is logged and not retried, as at arrival: retrying would ask the
 * decision model again.
 */
export async function processMailSpamJob(job: { userId: string; payload: Record<string, unknown> }): Promise<void> {
  const outcome = await sortArrivedMail(job)
  if (outcome === 'spam') return
  const messageId = job.payload.messageId as string
  try {
    const { inboxDeps } = await import('./live')
    const { store } = await inboxDeps()
    const message = await store.getMessage(messageId)
    const mailbox = message && (await store.getMailbox(message.mailboxId))
    if (!message || !mailbox) return
    await afterKept({ messageId, mailbox, folder: message.folder })
  } catch (err) {
    console.error('[email] after a kept mail’s spam sort, its push, reading ahead or event failed', { messageId, outcome, error: err instanceof Error ? err.message : String(err) })
  }
}
