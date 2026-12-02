import { z } from 'zod'
import { renameRunBody } from '$lib/agent-runs/rename'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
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
  /** One of the person's own chats by its session id (GET /api/assistant/conversation?session=). */
  getSession(
    userId: string,
    sessionId: string,
  ): Promise<{ ok: true; conversation: unknown } | { ok: false; status: number; error: string }>
}

const listInput = z.object({}).strict()
const getInput = z
  .object({ run_id: z.number().int().positive().optional(), session_id: z.string().uuid().optional() })
  .strict()
  .refine((i) => (i.run_id === undefined) !== (i.session_id === undefined), {
    message: 'name exactly one of run_id or session_id',
  })
const renameInput = renameRunBody.extend({ run_id: z.number().int().positive() }).strict()

async function livePort(): Promise<ConversationsPort> {
  const [
    { runViewAccess },
    { agentRunsSource },
    { loadAssistantTranscript },
    { ownsChatSession },
    { getDb },
  ] = await Promise.all([
    import('$lib/server/agent-runs/access'),
    import('$lib/server/agent-runs/source'),
    import('$lib/server/assistant/conversation'),
    import('$lib/server/chat/current-conversation'),
    import('$lib/server/db'),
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
      const { sessionId, turns, running } = await loadAssistantTranscript(userId, session.sessionId)
      return { ok: true, conversation: { run_id: runId, sessionId, running, turns } }
    },
    getSession: async (userId, sessionId) => {
      if (!(await ownsChatSession(getDb(), userId, sessionId))) {
        return { ok: false, status: 404, error: `unknown chat session ${sessionId}` }
      }
      return { ok: true, conversation: await loadAssistantTranscript(userId, sessionId) }
    },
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
        'Read one of your own chats with the company agent as the chat transcript: run_id (from assistant.conversation_list) or session_id (a chat session id). The returned sessionId continues it; `running` says a reply is still being worked on. Only the person the chat ran for may read it.',
      auditClass: 'read',
      inputSchema: getInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = getInput.parse(input)
        const { userId, p } = await member(ctx)
        const out =
          i.run_id !== undefined ? await p.get(userId, i.run_id) : await p.getSession(userId, i.session_id!)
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
        `Renamed a conversation to “${input.title.trim()}”`,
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
  ]
}
