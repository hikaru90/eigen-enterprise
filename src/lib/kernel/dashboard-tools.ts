import { z } from 'zod'
import { inboxSchema, type Inbox } from '$lib/dashboard/inbox'
import { DASHBOARD_SECTIONS, parseSectionPrefs, type SectionPrefs } from '$lib/dashboard/sections'
import { KernelError } from './errors'
import type { ToolContext, ToolDescriptor } from './types'

/**
 * The dashboard as the person's inbox (wish 57d4249f): one read gathers every section (what
 * did I miss, what needs me) through the modules' own read tools as the caller; the person's
 * section choice (hide/show, order) is a read + a write. The dashboard is a client of these;
 * the CLI, MCP and the agent reach the same.
 */

export const KERNEL_DASHBOARD_TOOL_NAMES = ['dashboard.inbox', 'dashboard.sections', 'dashboard.set_sections'] as const

const section = z.enum(DASHBOARD_SECTIONS)
export const sectionPrefsSchema = z.object({ hidden: z.array(section), order: z.array(section) })

export type DashboardPort = {
  /** Every section as the caller may see it; a switched-off module's section is null. */
  inbox(ctx: ToolContext): Promise<Inbox>
  sections(userId: string): Promise<SectionPrefs>
  setSections(userId: string, prefs: SectionPrefs): Promise<void>
}

function humanId(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') throw new KernelError('permission_denied', 'The dashboard belongs to a person: only a person has one.')
  return ctx.principal.id
}

export function createDashboardTools(deps: { port: DashboardPort }): ToolDescriptor[] {
  return [
    {
      name: 'dashboard.inbox',
      module: 'kernel',
      summary:
        'Your dashboard (what you missed, what needs you), one entry per sidebar section, each read from that module as you: messages (unread total, conversations with unread and their newest message), coworkers (AI co-workers’ finished work of the last 7 days, linked), calls (live and upcoming calls, your recent call recaps), today (your calendar today, UTC day), email (unread in your inboxes, newest unread mail), drive (files added or changed in the last 7 days). A section is null while its module is switched off. Needs you: coworkers.needs_you, decisions.questions, questions.list, tasks.list, reminders.list.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: inboxSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => {
        humanId(ctx)
        return deps.port.inbox(ctx)
      },
    },
    {
      name: 'dashboard.sections',
      module: 'kernel',
      summary: `Your dashboard's section choice: hidden (sections you hid) and order (your order; sections not named follow in sidebar order). Sections: ${DASHBOARD_SECTIONS.join(', ')}.`,
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: sectionPrefsSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => deps.port.sections(humanId(ctx)),
    },
    {
      name: 'dashboard.set_sections',
      module: 'kernel',
      summary: `Set your dashboard's sections: hidden (the ones to hide) and order (the order to show them in; missing ones follow in sidebar order). Replaces the whole choice. Sections: ${DASHBOARD_SECTIONS.join(', ')}.`,
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => 'Changed the sections on their dashboard',
      inputSchema: sectionPrefsSchema.strict(),
      outputSchema: sectionPrefsSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const userId = humanId(ctx)
        const parsed = parseSectionPrefs(input)
        if (!parsed.ok) throw new KernelError('invalid_input', parsed.error)
        await deps.port.setSections(userId, parsed.prefs)
        return parsed.prefs
      },
    },
  ]
}
