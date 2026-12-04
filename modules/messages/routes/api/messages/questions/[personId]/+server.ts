import { KernelError } from '$lib/kernel/errors'
import type { RequestHandler } from '$lib/module-kit/types'
import { questionsRoute } from '../../../../../questions-run'

/** The open questions the person and this member asked each other by name (questions.list with_person). */
export const GET: RequestHandler = ({ locals, params }) =>
  questionsRoute(locals.user, 'Loading the questions in a DM (/api/messages)', 'questions.list', async () => ({
    with_person: params.personId,
    status: 'open',
  }))

/** { text } — ask this member a question from the DM (questions.ask to that one person). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  questionsRoute(
    locals.user,
    'Asking a question in a DM (/api/messages)',
    'questions.ask',
    async () => {
      const body = (await request.json().catch(() => null)) as { text?: unknown } | null
      if (!body || typeof body.text !== 'string' || !body.text.trim())
        throw new KernelError('invalid_input', 'text is required')
      return { text: body.text.trim(), person_ids: [params.personId] }
    },
    (question) => ({ question }),
  )
