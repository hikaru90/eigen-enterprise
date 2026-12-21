import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { renameRunBody } from '$lib/agent-runs/rename'
import { KernelError } from '$lib/kernel/errors'
import { ASSISTANT_MODULE_ID } from './manifest'

/**
 * assistant.* tools: renaming one of your own conversations — the same
 * effect as PATCH /api/agent/runs/[id] (runViewAccess + the runs source's
 * rename, which lets only the run's owner name it).
 */

export type ConversationsPort = {
  /** The route's access check: a company member (or why not). */
  access(userId: string): Promise<{ ok: true } | { ok: false; error: string }>
  rename(
    userId: string,
    runId: number,
    title: string,
  ): Promise<{ ok: true; run: unknown } | { ok: false; status: number; error: string }>
  /** Every conversation, newest activity first (the History tab, GET /api/agent/runs). */
  list(userId: string): Promise<unknown[]>
  /** One of the person's own chats as the chat shows it (GET /api/assistant/conversation?run=). */
  get(
    userId: string,
    runId: number,
  ): Promise<{ ok: true; conversation: unknown } | { ok: false; status: number; error: string }>
  /** Compact one of the person's own chats now (wish e4b3ffab), by its chat session id. */
  compact(
    userId: string,
    sessionId: string,
  ): Promise<
    | { ok: true; outcome: 'compacted' | 'nothing_to_compact' }
    | { ok: false; status: number; error: string }
  >
}

const listInput = z.object({}).strict()
const getInput = z.object({ run_id: z.number().int().positive() }).strict()
const compactInput = z.object({ session_id: z.string().uuid() }).strict()
const renameInput = renameRunBody.extend({ run_id: z.number().int().positive() }).strict()

async function livePort(): Promise<ConversationsPort> {
  const [{ runViewAccess }, { agentRunsSource }, { loadAssistantTranscript }] = await Promise.all([
    import('$lib/server/agent-runs/access'),
    import('$lib/server/agent-runs/source'),
    import('$lib/server/assistant/conversation'),
  ])
  return {
    access: async (userId) => {
      const a = await runViewAccess({ id: userId })
      return a.ok ? { ok: true } : { ok: false, error: a.error }
    },
    rename: (userId, runId, title) => agentRunsSource().rename(userId, runId, title),
    list: (userId) => agentRunsSource().list(userId),
    get: async (userId, runId) => {
      const session = await agentRunsSource().chatSessionOf(userId, runId)
      if (!session.ok) return session
      const { sessionId, turns } = await loadAssistantTranscript(userId, session.sessionId)
      return { ok: true, conversation: { run_id: runId, sessionId, turns } }
    },
    compact: (userId, sessionId) => agentRunsSource().compact(userId, sessionId),
  }
}

function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError(
      'no_person',
      'A conversation belongs to a person; this call runs as no person.',
    )
  }
  return ctx.principal.id
}

export function createAssistantTools(
  opts: { port?: () => Promise<ConversationsPort> } = {},
): ToolDescriptor[] {
  const port = opts.port ?? livePort
  const member = async (ctx: ToolContext): Promise<{ userId: string; p: ConversationsPort }> => {
    const userId = personOf(ctx)
    const p = await port()
    const access = await p.access(userId)
    if (!access.ok) throw new KernelError('permission_denied', access.error)
    return { userId, p }
  }
  return [
    {
      name: 'assistant.conversation_list',
      module: ASSISTANT_MODULE_ID,
      summary:
        'List the conversations with the company agent, newest activity first (the History tab): id (run_id), title, whether it is your own chat (`chat` and `renamable`), times.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        listInput.parse(input)
        const { userId, p } = await member(ctx)
        return { runs: await p.list(userId) }
      },
    },
    {
      name: 'assistant.conversation_get',
      module: ASSISTANT_MODULE_ID,
      summary:
        'Read one of your own past chats with the company agent as the chat transcript (run_id from assistant.conversation_list). The returned sessionId continues it. A reply turn with budgetEnd (steps | cost) ended its question at the reply budget: a "continue" message in that session is a new question with a fresh budget. Only the person the chat ran for may read it.',
      auditClass: 'read',
      inputSchema: getInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = getInput.parse(input)
        const { userId, p } = await member(ctx)
        const out = await p.get(userId, i.run_id)
        if (!out.ok)
          throw new KernelError(
            out.status === 404 ? 'invalid_input' : 'permission_denied',
            out.error,
          )
        return out.conversation
      },
    },
    {
      name: 'assistant.conversation_rename',
      module: ASSISTANT_MODULE_ID,
      summary:
        'Give one of your own conversations with the company agent a name (run_id: the agent run’s id; title: at most 120 characters). Only the person the conversation ran for may name it.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof renameInput>) =>
        fact('activity_assistant_conversation_rename', { title: input.title.trim() }),
      inputSchema: renameInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = renameInput.parse(input)
        const userId = personOf(ctx)
        const p = await port()
        const access = await p.access(userId)
        if (!access.ok) throw new KernelError('permission_denied', access.error)
        const out = await p.rename(userId, i.run_id, i.title)
        if (!out.ok)
          throw new KernelError(
            out.status === 404 ? 'invalid_input' : 'permission_denied',
            out.error,
          )
        return { run: out.run }
      },
    },
    {
      name: 'assistant.conversation_compact',
      module: ASSISTANT_MODULE_ID,
      summary:
        'Compact one of your own chats with the company agent now (session_id: the chat session id, as assistant.conversation_get returns it). Older turns become a model-written summary in the agent’s context only; the chat keeps showing every message, with a quiet marker where it was compacted. The chat is renamed from the summary unless you named it yourself. Outcome: compacted, or nothing_to_compact (still short). Long chats are also compacted automatically near the model’s context limit.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_assistant_conversation_compact'),
      inputSchema: compactInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = compactInput.parse(input)
        const { userId, p } = await member(ctx)
        const out = await p.compact(userId, i.session_id)
        if (!out.ok)
          throw new KernelError(
            out.status === 404 ? 'invalid_input' : 'permission_denied',
            out.error,
          )
        return { outcome: out.outcome }
      },
    },
  ]
}
