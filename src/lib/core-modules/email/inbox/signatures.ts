import type { InboxDeps } from './service'
import { InboxError } from './errors'
import { readableMailbox } from './service'
import { cleanSignature, MAX_SIGNATURE_CHARS } from './signature'

/**
 * A person's saved mail signatures (wish 333c71dd), one per mailbox they read. Everyone has their
 * own, in a shared mailbox too; nobody reads or changes someone else's.
 */

/** This person's signature for a mailbox they read; null = none saved. */
export async function getSignature(deps: InboxDeps, userId: string, mailboxId: string): Promise<string | null> {
  const box = await readableMailbox(deps, userId, mailboxId)
  return (await signaturesOf(deps, userId)).get(box.id) ?? null
}

/** Mailbox id → this person's signature. */
export async function signaturesOf(deps: InboxDeps, userId: string): Promise<Map<string, string>> {
  return new Map((await deps.store.listSignatures(userId)).map((s) => [s.mailboxId, s.text]))
}

/** Saves this person's signature for a mailbox they read; an empty text removes it. Returns what is saved now. */
export async function setSignature(deps: InboxDeps, userId: string, input: { mailboxId: string; text: string }): Promise<string | null> {
  const box = await readableMailbox(deps, userId, input.mailboxId)
  const text = cleanSignature(input.text)
  if (text.length > MAX_SIGNATURE_CHARS) throw new InboxError('invalid', `Keep a signature under ${MAX_SIGNATURE_CHARS} characters.`)
  if (text === '') {
    await deps.store.clearSignature(box.id, userId)
    return null
  }
  await deps.store.setSignature({ mailboxId: box.id, userId, text, updatedAt: deps.now?.() ?? new Date() })
  return text
}
