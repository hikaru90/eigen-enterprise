import { DRAFT_CHANGED, readableDraft } from './drafts'
import { InboxError } from './errors'
import { sendMail, type SendDeps, type SentResult } from './send'

/**
 * Sending a draft: a person's click (or the approved tool call), never background work. The draft
 * is taken for this one send first, so two tabs can't send it twice; it goes once the mail is out
 * and comes back unchanged when the send is refused. Same access rule and path as any mail (./send.ts).
 */
export async function sendDraft(deps: SendDeps, userId: string, input: { draftId: string; version: number }): Promise<SentResult> {
  const inbox = deps.inbox
  const draft = await readableDraft(inbox, userId, input.draftId)
  if (!(await inbox.drafts.claimSending(draft.id, input.version, inbox.now?.() ?? new Date()))) {
    throw new InboxError('conflict', DRAFT_CHANGED)
  }
  let sent: SentResult
  try {
    // Read after the claim: from here on nobody changes it.
    const taken = await readableDraft(inbox, userId, draft.id)
    sent = await sendMail(deps, userId, {
      mailboxId: taken.mailboxId,
      mode: taken.mode,
      parentId: taken.parentId,
      to: taken.to,
      cc: taken.cc,
      bcc: taken.bcc,
      subject: taken.subject,
      body: taken.body,
      uploads: await inbox.drafts.files(taken.id),
    })
  } catch (err) {
    await inbox.drafts.releaseSending(draft.id)
    throw err
  }
  await inbox.drafts.deleteSent(draft.id)
  return sent
}
