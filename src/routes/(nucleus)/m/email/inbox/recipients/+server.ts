import type { RequestHandler } from './$types'
import { randomUUID } from 'node:crypto'
import { error, json } from '@sveltejs/kit'
import { appKernel } from '$lib/server/boot'
import { requireMember } from '../../access.server'

/**
 * The compose form's address autocomplete: a UI client of the registry read
 * `email.recipient_suggest`, as the signed-in person (the CLI and the agent
 * call the same tool). GET ?q=…&limit=… — with company=1 also every person
 * in the company (the "whole company" entry).
 */
export const GET: RequestHandler = async ({ locals, url }) => {
  const me = await requireMember(locals)
  const query = url.searchParams.get('q') ?? ''
  const rawLimit = url.searchParams.get('limit')
  const limit = rawLimit === null ? undefined : Number(rawLimit)
  if (limit !== undefined && !Number.isInteger(limit)) error(400, 'limit must be a whole number')
  const company = url.searchParams.get('company') === '1'
  const kernel = await appKernel()
  const result = await kernel.registry.execute(
    'email.recipient_suggest',
    { query, ...(limit === undefined ? {} : { limit }), ...(company ? { company } : {}) },
    {
      principal: { id: me.userId, kind: 'human', roles: [me.isAdmin ? 'admin' : 'member'] },
      requestId: randomUUID(),
    },
  )
  return json(result)
}
