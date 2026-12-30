import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { ConversationHit, ConversationSearch, FoundMessage } from '$lib/server/chat/conversation-search'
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
  /** Messages in the person's own chats (chat/conversation-search.ts); days are read in their time zone. */
  search(userId: string, input: Omit<ConversationSearch, 'timeZone'>): Promise<{ hits: ConversationHit[]; total: number }>
  /** One of the person's messages with the ones around it; null: no such message of theirs. */
  around(userId: string, messageId: string): Promise<{ sessionId: string; messages: FoundMessage[] } | null>
  /** The History entry (run id + title) of each of these chats of the person, by session id. */
  entries(userId: string, sessionIds: string[]): Promise<Map<string, { runId: number; title: string }>>
  /** Whether the conversation a brain turn runs in is the person's own chat with the assistant. */
  isOwnChat(userId: string, conversation: { agentId: string; sessionId: string }): Promise<boolean>
}

const listInput = z.object({}).strict()
const getInput = z.object({ run_id: z.number().int().positive() }).strict()
const searchInput = z
  .object({
    query: z.string().trim().min(1).max(500).optional().describe('Words to look for: any of them matches, in any word form.'),
    from: z.iso.date().optional().describe('First day (YYYY-MM-DD), in the person’s time zone.'),
    to: z.iso.date().optional().describe('Last day (YYYY-MM-DD), included.'),
    around: z.uuid().optional().describe('Instead of a search: the id of a found message, to read it with the 5 before and after it.'),
    order: z.enum(['relevance', 'newest']).optional().describe('Default: relevance with a query, newest without one.'),
    limit: z.number().int().min(1).max(20).optional().describe('Default 10.'),
    offset: z.number().int().min(0).max(10_000).optional(),
  })
  .strict()
  .refine((i) => i.query || i.from || i.to || i.around, { message: 'Give a query, a day range (from / to), or around.' })
  .refine((i) => !i.around || Object.keys(i).filter((k) => i[k as keyof typeof i] !== undefined).length === 1, {
    message: 'around stands alone.',
  })
  .refine((i) => !i.from || !i.to || i.from <= i.to, { message: 'from is after to.' })

/** Chats are private to their person: only that person's own chat with the assistant brings them up. */
const OWN_CHAT_ONLY =
  'Earlier chats are private to the person: they are searched only from their own chat with the assistant in the app, not from a group, a call, a background run or a module.'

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
    search: async (userId, input) => {
      const [{ getDb }, { searchConversations }, { getUserPreferredTimezone }] = await Promise.all([
        import('$lib/server/db'),
        import('$lib/server/chat/conversation-search'),
        import('$lib/server/memory/user-timezone'),
      ])
      // The registry runs this in the person's own row-level-security session (principal-scope.ts).
      return searchConversations(getDb(), userId, { ...input, timeZone: await getUserPreferredTimezone(userId) })
    },
    around: async (userId, messageId) => {
      const [{ getDb }, { messagesAround }] = await Promise.all([
        import('$lib/server/db'),
        import('$lib/server/chat/conversation-search'),
      ])
      return messagesAround(getDb(), userId, messageId)
    },
    entries: async (userId, sessionIds) => {
      const { durableConversationKey } = await import('$lib/kernel/engines/durable')
      const wanted = new Set(sessionIds)
      const found = new Map<string, { runId: number; title: string }>()
      for (const run of await agentRunsSource().list(userId)) {
        if (!run.renamable || !run.chat) continue
        for (const id of wanted) {
          if (run.conversationKey === durableConversationKey(run.agentId, id)) found.set(id, { runId: run.id, title: run.title })
        }
      }
      return found
    },
    isOwnChat: async (userId, { agentId, sessionId }) => {
      const [{ isAssistantChat }, { durableConversationKey }] = await Promise.all([
        import('$lib/server/chat/mirror-durable-turn'),
        import('$lib/kernel/engines/durable'),
      ])
      return isAssistantChat({ conversationKey: durableConversationKey(agentId, sessionId), agentId, llmUserId: userId })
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
      name: 'assistant.conversation_search',
      module: ASSISTANT_MODULE_ID,
      summary:
        'Search what was said in your own earlier chats with the company agent: any word matches in any word form (German and English), rare words count more; optionally between two days. Each hit has its time, who said it, the message before and after it, and its chat (run_id for assistant.conversation_get). Several short searches with other words find more than one long one; `around` reads on from a hit. Only the person the chats belong to can search them.',
      auditClass: 'read',
      inputSchema: searchInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = searchInput.parse(input)
        const { userId, p } = await member(ctx)
        if (ctx.principal.via !== undefined) {
          const own = ctx.principal.via === 'brain' && ctx.conversation && (await p.isOwnChat(userId, ctx.conversation))
          if (!own) throw new KernelError('permission_denied', OWN_CHAT_ONLY)
        }
        const chatOf = (entries: Map<string, { runId: number; title: string }>, sessionId: string) => {
          const entry = entries.get(sessionId)
          return { session_id: sessionId, run_id: entry?.runId ?? null, title: entry?.title ?? null }
        }
        if (i.around) {
          const found = await p.around(userId, i.around)
          if (!found) throw new KernelError('invalid_input', 'No such message in your own chats.')
          return { ...chatOf(await p.entries(userId, [found.sessionId]), found.sessionId), messages: found.messages }
        }
        const limit = i.limit ?? 10
        const offset = i.offset ?? 0
        const { hits, total } = await p.search(userId, {
          ...(i.query ? { query: i.query } : {}),
          ...(i.from ? { from: i.from } : {}),
          ...(i.to ? { to: i.to } : {}),
          order: i.query ? (i.order ?? 'relevance') : 'newest',
          limit,
          offset,
        })
        const entries = hits.length > 0 ? await p.entries(userId, [...new Set(hits.map((h) => h.sessionId))]) : new Map()
        return {
          total,
          hits: hits.map(({ sessionId, ...hit }) => ({ ...hit, ...chatOf(entries, sessionId) })),
          next_offset: offset + hits.length < total && hits.length > 0 ? offset + hits.length : null,
        }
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
