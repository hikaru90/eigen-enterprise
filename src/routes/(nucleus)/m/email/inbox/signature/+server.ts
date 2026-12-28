import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { error, json } from '@sveltejs/kit'
import { appKernel } from '$lib/server/boot'
import { INBOX_ERROR_STATUS, InboxError } from '../../../../../../lib/core-modules/email/inbox/errors'
import { requireMember } from '../../access.server'

/**
 * The signature dialog's reads (wishes 3a7f2bbe, 333c71dd), as the signed-in person (the CLI and the
 * agent call the same tools): GET ?mailboxId=… is what is saved (`email.signature_get`), with
 * &generate=1 a new one from the person's profile (`email.signature_generate`). Saving is the page's
 * ?/saveSignature.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
  const me = await requireMember(locals)
  const mailboxId = url.searchParams.get('mailboxId')
  if (mailboxId === null || mailboxId.trim() === '') error(400, 'mailboxId must not be empty')
  const tool = url.searchParams.get('generate') === '1' ? 'email.signature_generate' : 'email.signature_get'
  const kernel = await appKernel()
  try {
    const result = await kernel.registry.execute(tool, { mailboxId }, {
      principal: { id: me.userId, kind: 'human', roles: [me.isAdmin ? 'admin' : 'member'] },
      requestId: randomUUID(),
    })
    return json(result)
  } catch (err) {
    if (err instanceof InboxError) error(INBOX_ERROR_STATUS[err.code], err.message)
    throw err
  }
}
