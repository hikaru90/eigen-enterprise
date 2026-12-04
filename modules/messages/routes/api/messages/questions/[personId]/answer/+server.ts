import { KernelError } from '$lib/kernel/errors'
import type { RequestHandler } from '$lib/module-kit/types'
import { questionsRoute } from '../../../../../../questions-run'

/** { question_id, text } — answer a question from the DM's questions pop-up (questions.answer as the person). */
export const POST: RequestHandler = ({ locals, request }) =>
  questionsRoute(
    locals.user,
    'Answering a question in a DM (/api/messages)',
    'questions.answer',
    async () => {
      const body = (await request.json().catch(() => null)) as { question_id?: unknown; text?: unknown } | null
      if (!body || typeof body.question_id !== 'string' || !body.question_id)
        throw new KernelError('invalid_input', 'question_id is required')
      if (typeof body.text !== 'string' || !body.text.trim()) throw new KernelError('invalid_input', 'text is required')
      return { question_id: body.question_id, text: body.text.trim() }
    },
    (question) => ({ question }),
  )
