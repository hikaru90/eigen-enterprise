import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { QuestionActor, TeamQuestionDeps, TeamQuestionView } from '$lib/server/memory/team-questions/service'
import { ONLY_PEOPLE_ASK } from '$lib/server/memory/team-questions/store'
import { liveMemoryWriterOf, requireWriter, type MemoryWriter } from './assistant-writes'
import { QUESTION_TOOL_NAMES } from './manifest'

/**
 * questions.* kernel tools (namespace owned by the memory module): team
 * questions (Contribute 057cd4d5) — a member puts a short question to the
 * whole company or to chosen groups and people, with free tags; the audience
 * reads it in Memory › Questions and answers it there (not the chat). Who acts
 * is resolved like Memory writes (assistant-writes.ts): a person acts as
 * themself, the company assistant for the person it is answering, or the call
 * fails loud. Not approval-gated: the person asked for it, and it only lands
 * with colleagues inside the company (like tasks.assign).
 */

export { QUESTION_TOOL_NAMES }

export type QuestionToolDeps = {
  deps?: () => Promise<TeamQuestionDeps>
  writerOf?: (ctx: ToolContext) => Promise<MemoryWriter | null>
}

const questionId = z.string().min(1).describe('The question id (from questions.list).')
const emptyInput = z.object({}).strict()
const askInput = z
  .object({
    text: z.string().min(1).max(500).describe('The question, short and crisp — one line people can answer.'),
    tags: z.array(z.string().min(1).max(40)).max(8).optional().describe('Free tags for categories and topics, e.g. ["hr", "travel"]; reuse the ones in questions.tags.'),
    audience: z
      .enum(['company', 'chosen'])
      .optional()
      .describe('company = every member; chosen = the group_ids and person_ids. Leave out: chosen when ids are given, else company.'),
    group_ids: z.array(z.string().min(1)).max(50).optional().describe('Ask these groups (members.group_list).'),
    person_ids: z.array(z.string().min(1)).max(200).optional().describe('Ask these members (members.list), never contacts.'),
  })
  .strict()
const listInput = z
  .object({
    tag: z.string().min(1).max(40).optional().describe('Only questions with this tag.'),
    status: z.enum(['open', 'closed', 'all']).optional().describe('Default all.'),
    for_me: z.boolean().optional().describe('Only open questions asked of the person by someone else that they have not answered yet.'),
    with_person: z
      .string()
      .min(1)
      .optional()
      .describe('A member id (members.list): only the questions the person and that member asked each other by name — what the DM with them shows.'),
  })
  .strict()
const idInput = z.object({ question_id: questionId }).strict()
const editAnswerInput = z
  .object({
    answer_id: z.string().min(1).describe('The answer id (answers[].id in questions.get / questions.list).'),
    text: z.string().min(1).max(4000).describe('The new answer text; replaces the old one.'),
  })
  .strict()
const answerInput = z.object({ question_id: questionId, text: z.string().min(1).max(4000) }).strict()

async function liveDeps(): Promise<TeamQuestionDeps> {
  const { teamQuestionDeps } = await import('$lib/server/memory/team-questions/live')
  return teamQuestionDeps()
}

const service = () => import('$lib/server/memory/team-questions/service')
const view = (out: unknown) => out as TeamQuestionView | undefined
const short = (text: string) => (text.length <= 80 ? text : `${text.slice(0, 79)}…`)
const audienceLine = (q: TeamQuestionView) =>
  [...q.audience.groups.map((g) => g.name), ...q.audience.people.map((p) => p.name)].join(', ')

export function createQuestionTools(opts: QuestionToolDeps = {}): ToolDescriptor[] {
  const deps = opts.deps ?? liveDeps
  const writerOf = opts.writerOf ?? liveMemoryWriterOf
  const actor = async (ctx: ToolContext): Promise<QuestionActor> => {
    const w = requireWriter(await writerOf(ctx))
    return { userId: w.userId, via: w.kind === 'assistant' ? 'assistant' : 'person' }
  }
  const userOf = async (ctx: ToolContext) => (await actor(ctx)).userId
  // Every member's questions (CB3: the brain reaches them as the member).
  const base: Pick<ToolDescriptor, 'module' | 'permission'> = { module: 'memory', permission: { roles: ['admin', 'member', 'agent'] } }

  return [
    {
      ...base,
      name: 'questions.ask',
      summary:
        'Put a short question to colleagues for the person you work for: the whole company (no group_ids / person_ids) or chosen groups and members, with free tags for categories and topics. They read it under Memory › Questions and answer there — it is not a chat message. Use for questions people answer when they can; for work to do use tasks.assign.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof askInput>, output: unknown) => {
        const q = view(output)
        if (!q) return fact('activity_questions_ask_unknown', { text: short(input.text) })
        return q.audience.kind === 'company'
          ? fact('activity_questions_ask_company', { author: q.author.name, text: short(q.text) })
          : fact('activity_questions_ask', { author: q.author.name, audience: audienceLine(q), text: short(q.text) })
      },
      inputSchema: askInput,
      handler: async (ctx, input) => {
        const i = askInput.parse(input)
        // Wish 8581d484: questions to members are people asking people — an AI co-worker never asks one
        // (the assistant asks only on its person's word, as that person).
        const asker = requireWriter(await writerOf(ctx))
        if (asker.kind === 'coworker') throw new KernelError('permission_denied', ONLY_PEOPLE_ASK)
        const named = (i.group_ids?.length ?? 0) + (i.person_ids?.length ?? 0) > 0
        if (i.audience === 'company' && named) throw new KernelError('invalid_input', 'audience company takes no group_ids or person_ids.')
        const chosen = i.audience ? i.audience === 'chosen' : named
        return (await service()).askQuestion(await deps(), { userId: asker.userId, via: asker.kind === 'assistant' ? 'assistant' : 'person' }, {
          text: i.text,
          tags: i.tags ?? [],
          audience: chosen ? { kind: 'chosen', groupIds: i.group_ids ?? [], userIds: i.person_ids ?? [] } : { kind: 'company' },
        })
      },
    },
    {
      ...base,
      name: 'questions.list',
      summary:
        'List the team questions the person can read (asked by them, of the company, of their groups or of them), newest first, with tags, audience, status and answers; filter by tag, status, for_me (open, asked of them, not answered by them yet), or with_person (what the person and one member asked each other by name).',
      auditClass: 'read',
      inputSchema: listInput,
      handler: async (ctx, input) => {
        const i = listInput.parse(input)
        return (await service()).listQuestions(await deps(), await userOf(ctx), {
          tag: i.tag,
          status: i.status,
          forMe: i.for_me,
          withPerson: i.with_person,
        })
      },
    },
    {
      ...base,
      name: 'questions.get',
      summary: 'One team question with its answers (only one the person can read).',
      auditClass: 'read',
      inputSchema: idInput,
      handler: async (ctx, input) => (await service()).getQuestion(await deps(), await userOf(ctx), idInput.parse(input).question_id),
    },
    {
      ...base,
      name: 'questions.answer',
      summary: 'Answer an open team question for the person you work for, on their word; the answer is shown under the question to everyone who can read it.',
      auditClass: 'mutate',
      // The answer itself stays out of the audit line.
      activity: (_input: z.infer<typeof answerInput>, output: unknown) => {
        const q = view(output)
        const author = q?.answers.at(-1)?.author.name
        return q && author ? fact('activity_questions_answer', { author, text: short(q.text) }) : fact('activity_questions_answer_unknown')
      },
      inputSchema: answerInput,
      handler: async (ctx, input) => {
        const i = answerInput.parse(input)
        return (await service()).answerQuestion(await deps(), await actor(ctx), i.question_id, i.text)
      },
    },
    {
      ...base,
      name: 'questions.edit_answer',
      summary:
        'Change the text of an answer the person wrote to a team question, on their word; only the answer’s author, and only while the question is open (a closed question’s answers stay as they were). The answer shows as edited.',
      auditClass: 'mutate',
      // The answer itself stays out of the audit line.
      activity: (input: z.infer<typeof editAnswerInput>, output: unknown) => {
        const q = view(output)
        const author = q?.answers.find((a) => a.id === input.answer_id)?.author.name
        return q && author
          ? fact('activity_questions_edit_answer', { author, text: short(q.text) })
          : fact('activity_questions_edit_answer_unknown')
      },
      inputSchema: editAnswerInput,
      handler: async (ctx, input) => {
        const i = editAnswerInput.parse(input)
        return (await service()).editAnswer(await deps(), await actor(ctx), i.answer_id, i.text)
      },
    },
    {
      ...base,
      name: 'questions.close',
      summary: 'Close a team question the person asked: it keeps its answers and takes no new ones.',
      auditClass: 'mutate',
      activity: (_input: z.infer<typeof idInput>, output: unknown) => {
        const q = view(output)
        return q ? fact('activity_questions_close', { author: q.author.name, text: short(q.text) }) : fact('activity_questions_close_unknown')
      },
      inputSchema: idInput,
      handler: async (ctx, input) => (await service()).closeQuestion(await deps(), await actor(ctx), idInput.parse(input).question_id),
    },
    {
      ...base,
      name: 'questions.delete',
      summary:
        'Delete a team question for good, on the person’s word: its answers go with it. Allowed for the person who asked it, an owner or admin, and — for a question the company brain asked (askedByBrain) — anyone it is addressed to. canDelete in questions.list says whether the person may.',
      auditClass: 'mutate',
      activity: (_input: z.infer<typeof idInput>, output: unknown) => {
        const out = output as { text?: string } | undefined
        return out?.text ? fact('activity_questions_delete', { text: short(out.text) }) : fact('activity_questions_delete_unknown')
      },
      inputSchema: idInput,
      handler: async (ctx, input) => (await service()).deleteQuestion(await deps(), await actor(ctx), idInput.parse(input).question_id),
    },
    {
      ...base,
      name: 'questions.tags',
      summary: 'The tags in use on the team questions the person can read, most used first — reuse them when asking.',
      auditClass: 'read',
      inputSchema: emptyInput,
      handler: async (ctx) => (await service()).listQuestionTags(await deps(), await userOf(ctx)),
    },
  ]
}
