import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'

/**
 * The dashboard greeting (owner, 2026-12-20): with the company's AI connected, the header says
 * "Good morning, A" and, under it, one short warm line the AI wrote about where the company stands
 * now (what moves in the projects, what closed this week, a milestone coming up) — or, on a quiet
 * day, a short fitting line to start with. Without AI the header stays as it was (`no_ai`).
 *
 * The caller names their own local day and day part (the client's clock: structure, no model);
 * the line is written at most once per person per (day, part) and kept, so every later read of the
 * same (day, part) costs nothing. The dashboard is a client of this tool; the CLI, MCP and the
 * agent reach the same read.
 */

export const KERNEL_GREETING_TOOL_NAMES = ['dashboard.greeting'] as const

export const DAY_PARTS = ['morning', 'afternoon', 'evening'] as const
export type DayPart = (typeof DAY_PARTS)[number]

/**
 * A calendar day as YYYY-MM-DD that exists (2026-02-30 does not). Zod v4 still runs the refine
 * after the regex failed, so the refine never trusts its input to be a date: an unparseable day
 * ('20.12.2026') is an invalid input, never a RangeError from toISOString.
 */
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'day is YYYY-MM-DD')
  .refine((d) => {
    const at = Date.parse(`${d}T00:00:00Z`)
    return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === d
  }, 'day is not a calendar day')

export const greetingInputSchema = z
  .object({
    part: z.enum(DAY_PARTS).describe('Your local part of the day: morning, afternoon or evening.'),
    day: isoDay.describe('Your local day, YYYY-MM-DD (today where you are).'),
  })
  .strict()
export type GreetingInput = z.infer<typeof greetingInputSchema>

export const dashboardGreetingSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('written'),
    /** One or two short sentences, no greeting words, no emoji, no quotes around it. */
    line: z.string().min(1),
    /** When the line was written (ISO). */
    writtenAt: z.string(),
  }),
  /** The company has no usable AI provider, or AI is off (no credit, no budget, a limit reached). */
  z.object({ status: z.literal('no_ai') }),
])
export type DashboardGreeting = z.infer<typeof dashboardGreetingSchema>

export type GreetingPort = {
  /** The caller's line for (day, part): the kept one, else written now (one model call), else no_ai. */
  greeting(ctx: ToolContext, input: GreetingInput): Promise<DashboardGreeting>
}

export function createGreetingTools(deps: { port: GreetingPort }): ToolDescriptor[] {
  return [
    {
      name: 'dashboard.greeting',
      module: 'kernel',
      summary:
        'The line under your dashboard greeting ("Good morning, A"): one or two short sentences the company AI wrote about where the company stands now — what moves in the projects you may see, what closed this week, a milestone or deadline coming up, the last 7 days of activity — or, when nothing notable happened, a short fitting line to start with. In your language. Give your local day (YYYY-MM-DD) and part of the day (morning, afternoon, evening): the line is written once per day part and then kept. status no_ai: the company has no AI provider or its AI is off.',
      auditClass: 'read',
      inputSchema: greetingInputSchema,
      outputSchema: dashboardGreetingSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        if (ctx.principal.kind !== 'human') throw new KernelError('permission_denied', 'The dashboard belongs to a person: only a person has one.')
        return deps.port.greeting(ctx, greetingInputSchema.parse(input))
      },
    },
  ]
}
