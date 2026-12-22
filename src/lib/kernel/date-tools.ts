import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'

/**
 * `dates.parse`: a date in plain language → the date (owner 2026-12-22, the yellow box in the date field). The
 * field is a client of the tool, so the CLI, MCP and the agent read dates the same way. Nothing is saved.
 */
export const KERNEL_DATE_TOOL_NAMES = ['dates.parse'] as const

const isTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export const parseDateInput = z
  .object({
    text: z.string().trim().min(1).max(200).describe('one date in the person’s own words, any language, e.g. "next Friday", "in six weeks", "3 March 1985"'),
    time_zone: z.string().refine(isTimeZone, 'Not a time zone').describe('IANA zone the words are meant in, e.g. Europe/Berlin'),
    with_time: z.boolean().optional().describe('also read a time of day, to the nearest quarter of an hour'),
  })
  .strict()

export type ParseDatePort = {
  parse(ctx: ToolContext, input: { text: string; timeZone: string; withTime: boolean }): Promise<{ day: string | null; time: string | null }>
}

export function createDateTools(deps: { port: ParseDatePort }): ToolDescriptor[] {
  return [
    {
      name: 'dates.parse',
      module: 'kernel',
      summary:
        'Turn a date in plain language ("next Friday", "in six weeks", "the last day of March") into the date. Returns day (YYYY-MM-DD, null when the words name no date) and, with with_time, time (HH:mm, null when none is said). The decision model picks from the calendar; nothing is saved.',
      auditClass: 'read',
      inputSchema: parseDateInput,
      outputSchema: z.object({ day: z.string().nullable(), time: z.string().nullable() }),
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = parseDateInput.parse(input)
        return deps.port.parse(ctx, { text: i.text, timeZone: i.time_zone, withTime: i.with_time ?? false })
      },
    },
  ]
}
