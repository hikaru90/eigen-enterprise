import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { error, json } from '@sveltejs/kit'
import { appKernel } from '$lib/server/boot'
import { requireMember } from '../../access.server'

/**
 * The compose form's "Generate signature" (wish 3a7f2bbe): a UI client of the
 * registry read `email.signature_generate`, as the signed-in person (the CLI
 * and the agent call the same tool). GET ?mailboxId=… — the mailbox written from.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
  const me = await requireMember(locals)
  const mailboxId = url.searchParams.get('mailboxId')
  if (mailboxId !== null && mailboxId.trim() === '') error(400, 'mailboxId must not be empty')
  const kernel = await appKernel()
  const result = await kernel.registry.execute('email.signature_generate', mailboxId === null ? {} : { mailboxId }, {
    principal: { id: me.userId, kind: 'human', roles: [me.isAdmin ? 'admin' : 'member'] },
    requestId: randomUUID(),
  })
  return json(result)
}
