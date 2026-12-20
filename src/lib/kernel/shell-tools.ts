import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'

/**
 * The sidebar's counters and attention marks (owner, 2026-12-20): per person, on every page, what
 * waits for them in each part of the app — unread messages, unread mail in the Inbox of the
 * mailboxes they read, calls that ring or wait for them and calls they missed, calendar invitations
 * waiting for their answer — and a mark (no number) on a part that needs them (Website: an app whose
 * deploy failed, a certificate that keeps failing). Each figure is read from that module's own
 * registry read tools as the caller, only while the module is on, so it is exactly what they may
 * see. The shell is a client of this read; the CLI, MCP and the agent reach the same.
 */

export const KERNEL_SHELL_TOOL_NAMES = ['shell.attention'] as const

/** The sidebar entries that carry a number. */
export const NAV_COUNT_MODULES = ['messages', 'email', 'calls', 'calendar'] as const
export type NavCountModule = (typeof NAV_COUNT_MODULES)[number]

/** The sidebar entries that carry a mark (no number). */
export const NAV_ATTENTION_MODULES = ['website'] as const
export type NavAttentionModule = (typeof NAV_ATTENTION_MODULES)[number]

/** Why a part of the app needs the person: structured states the module stores, never words. */
export const ATTENTION_KINDS = ['app_failed', 'certificate_failing'] as const

export const shellAttentionSchema = z.object({
  /** One per module that is on and readable by the caller, zero included (a module off: absent). */
  counts: z.array(z.object({ module: z.enum(NAV_COUNT_MODULES), count: z.number().int() })),
  /** The parts that need the caller, each with what (an app by name, a certificate by host). */
  attention: z.array(
    z.object({
      module: z.enum(NAV_ATTENTION_MODULES),
      reasons: z.array(z.object({ kind: z.enum(ATTENTION_KINDS), subject: z.string() })),
    }),
  ),
  /** A module whose read failed: its figure is left out, the error says why (the rest still count). */
  failed: z.array(z.object({ module: z.string(), error: z.string() })),
})
export type ShellAttention = z.infer<typeof shellAttentionSchema>

export type ShellAttentionPort = {
  /** The caller's counters and marks (each module read as them). */
  attention(ctx: ToolContext): Promise<ShellAttention>
}

export function createShellTools(deps: { port: ShellAttentionPort }): ToolDescriptor[] {
  return [
    {
      name: 'shell.attention',
      module: 'kernel',
      summary:
        'What waits for you in each part of the app — the numbers and marks on your sidebar. counts (one per module that is on): messages = your unread messages; email = unread mail in the Inbox of the mailboxes you read (disabled mailboxes left out); calls = calls ringing for you or waiting for you now (people are in a meeting you were invited to and you have not joined or declined) plus calls you missed since you were last in a call (your 20 newest calls); calendar = events a colleague invited you to that still have no answer from you (the next 62 days, a series once) plus appointments found in your mail still waiting to be accepted or dismissed (calendar.proposals). attention: parts that need you, without a number — website (owner and admins): an app whose deploy failed (website.app_list status failed) or a certificate that keeps failing (substrate.status). failed: a module whose read failed, left out of counts.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: shellAttentionSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => {
        if (ctx.principal.kind !== 'human') throw new KernelError('permission_denied', 'The sidebar belongs to a person: only a person has one.')
        return deps.port.attention(ctx)
      },
    },
  ]
}
