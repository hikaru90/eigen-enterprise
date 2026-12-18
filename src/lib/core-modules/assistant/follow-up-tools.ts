import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { KernelError } from '$lib/kernel/errors'
import type { FollowUpStore } from '$lib/server/assistant/follow-ups-live'
import { followUpDueAt } from '$lib/server/assistant/follow-ups'
import { ASSISTANT_MODULE_ID } from './manifest'

/**
 * assistant.follow_up_* (wish 8ec921d9): the brain's way to keep "I'll tell you when …".
 * A follow-up is a check the brain runs later in the same chat; its reply lands in the chat
 * and the person is notified (src/lib/server/assistant/follow-ups.ts). From a chat turn the
 * chat is the one the brain talks in (ToolContext.conversation); from the CLI, name it.
 */

/** The chat agent: the conversations of /api/chat are the orchestrator's. */
const CHAT_AGENT_ID = 'orchestrator'

const scheduleInput = z
  .object({
    check: z.string().trim().min(1).max(2000),
    in_minutes: z
      .number()
      .int()
      .min(1)
      .max(30 * 24 * 60)
      .optional(),
    at: z.string().datetime({ offset: true }).optional(),
    session_id: z.string().uuid().optional(),
  })
  .strict()
const listInput = z.object({}).strict()
const cancelInput = z.object({ id: z.string().uuid() }).strict()

function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError(
      'no_person',
      'A follow-up is promised to a person; this call runs as no person.',
    )
  }
  return ctx.principal.id
}

async function liveStore(): Promise<FollowUpStore> {
  const { liveFollowUpStore } = await import('$lib/server/assistant/follow-ups-live')
  return liveFollowUpStore()
}

export function createFollowUpTools(
  opts: { store?: () => Promise<FollowUpStore>; now?: () => Date } = {},
): ToolDescriptor[] {
  const store = opts.store ?? liveStore
  const now = opts.now ?? (() => new Date())
  return [
    {
      name: 'assistant.follow_up_schedule',
      module: ASSISTANT_MODULE_ID,
      summary:
        'Keep a promise to come back: schedule a follow-up check (check: what to look at and report, in your words) in in_minutes or at an ISO instant (at most 30 days ahead). When it is due you run the check in this chat, your reply lands here and the person gets a notification. Use it in the SAME reply whenever you say you will tell them when something is done. Outside a chat, name it with session_id.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof scheduleInput>) =>
        fact('activity_assistant_follow_up_schedule', { check: input.check.trim().slice(0, 80) }),
      inputSchema: scheduleInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = scheduleInput.parse(input)
        const userId = personOf(ctx)
        const sessionId = i.session_id ?? ctx.conversation?.sessionId
        if (!sessionId) {
          throw new KernelError(
            'invalid_input',
            'Not called from a chat: name the chat with session_id.',
          )
        }
        const agentId = i.session_id ? CHAT_AGENT_ID : (ctx.conversation?.agentId ?? CHAT_AGENT_ID)
        let dueAt: Date
        try {
          dueAt = followUpDueAt(
            {
              ...(i.in_minutes === undefined ? {} : { in_minutes: i.in_minutes }),
              ...(i.at === undefined ? {} : { at: i.at }),
            },
            now(),
          )
        } catch (err) {
          throw new KernelError('invalid_input', err instanceof Error ? err.message : String(err))
        }
        const followUp = await (
          await store()
        ).schedule(userId, { agentId, sessionId, checkText: i.check, dueAt })
        return { followUp }
      },
    },
    {
      name: 'assistant.follow_up_list',
      module: ASSISTANT_MODULE_ID,
      summary:
        'List your follow-ups with the company agent (newest first): what it will check, when, and whether it is pending, delivered, failed (with why) or cancelled.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        listInput.parse(input)
        return { followUps: await (await store()).list(personOf(ctx)) }
      },
    },
    {
      name: 'assistant.follow_up_cancel',
      module: ASSISTANT_MODULE_ID,
      summary: 'Cancel one of your pending follow-ups (id from assistant.follow_up_list).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_assistant_follow_up_cancel'),
      inputSchema: cancelInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = cancelInput.parse(input)
        const cancelled = await (await store()).cancel(personOf(ctx), i.id)
        if (!cancelled)
          throw new KernelError('invalid_input', `There is no pending follow-up ${i.id}.`)
        return { cancelled }
      },
    },
  ]
}
