import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { inboxSchema, type Inbox } from '$lib/dashboard/inbox'
import { DONE_KINDS, doneKey, type DoneKind } from '$lib/dashboard/needs-you-done'
import { DASHBOARD_SECTIONS, parseSectionPrefs, SECTION_WIDTHS, type SectionPrefs } from '$lib/dashboard/sections'
import { KernelError } from './errors'

/**
 * The dashboard as the person's inbox (wish 57d4249f): one read gathers every section (what
 * did I miss, what needs me) through the modules' own read tools as the caller; the person's
 * section choice (hide/show, order) is a read + a write. The dashboard is a client of these;
 * the CLI, MCP and the agent reach the same.
 */

export const KERNEL_DASHBOARD_TOOL_NAMES = [
  'dashboard.inbox',
  'dashboard.sections',
  'dashboard.set_sections',
  'dashboard.inbox_done',
  'dashboard.inbox_undone',
  'dashboard.inbox_done_list',
] as const

const section = z.enum(DASHBOARD_SECTIONS)
export const sectionPrefsSchema = z.object({
  hidden: z.array(section),
  order: z.array(section),
  widths: z.partialRecord(section, z.enum(SECTION_WIDTHS)).optional(),
})

export type DashboardPort = {
  /** Every section as the caller may see it; a switched-off module's section is null. */
  inbox(ctx: ToolContext): Promise<Inbox>
  sections(userId: string): Promise<SectionPrefs>
  setSections(userId: string, prefs: SectionPrefs): Promise<void>
  /** The Needs-you item keys (`<kind>:<id>`) the person ticked off (wish 10323d4d). */
  doneKeys(userId: string): Promise<string[]>
  markDone(userId: string, key: string): Promise<void>
  undoDone(userId: string, key: string): Promise<void>
}

const doneInput = z
  .object({
    kind: z
      .enum(DONE_KINDS)
      .describe('approval (a pending approval: ticking off does not decide it), decision (a decision question), question (a colleague’s question), module (a module notice; id as dashboard shows it, failed/<module>/<since> or deploy/<module>/<commit>).'),
    id: z.string().min(1).max(300).describe('The item’s id from its source (approval id, decision id, question id, module notice id).'),
  })
  .strict()
const doneOutput = z.object({ kind: z.enum(DONE_KINDS), id: z.string(), done: z.boolean() })

/** `<kind>:<id>` back to its parts; a key of a kind no longer known is left out. */
function parseKey(key: string): { kind: DoneKind; id: string } | null {
  const at = key.indexOf(':')
  const kind = key.slice(0, at)
  return at > 0 && (DONE_KINDS as readonly string[]).includes(kind) ? { kind: kind as DoneKind, id: key.slice(at + 1) } : null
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
        'Your dashboard (what you missed, what needs you), one entry per sidebar section, each read from that module as you: messages (unread total, conversations with unread and their newest message), coworkers (AI co-workers’ finished work of the last 7 days, linked), calls (live and upcoming calls; your recent calls with a recap: the recap, who was in them, when, and its one-sentence topic), today (your calendar today, UTC day), email (unread in your inboxes, newest unread mail), drive (files added or changed in the last 7 days), recap (your latest daily recap and when the next one comes, recap.latest), security (owner and admins: open findings by severity and when last checked, security.status). A section is null while its module is switched off. Needs you: coworkers.needs_you, decisions.questions, questions.list, tasks.list, reminders.list.',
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
      summary: `Your dashboard's section choice: hidden (sections you hid), order (your order; sections not named follow in the default order) and widths (the sections you sized: full, half or quarter of the 4-column grid; the rest use their default — brain full, calls, today and security a quarter, the others half). Sections, in the default order: ${DASHBOARD_SECTIONS.join(', ')}.`,
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: sectionPrefsSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => deps.port.sections(humanId(ctx)),
    },
    {
      name: 'dashboard.set_sections',
      module: 'kernel',
      summary: `Set your dashboard's sections: hidden (the ones to hide), order (the order to show them in; missing ones follow in the default order) and optionally widths ({ section: full | half | quarter }; replaces all sized sections; leave it out to keep the saved widths). Replaces hidden and order. Sections, in the default order: ${DASHBOARD_SECTIONS.join(', ')}.`,
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_dashboard_set_sections'),
      inputSchema: sectionPrefsSchema.strict(),
      outputSchema: sectionPrefsSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const userId = humanId(ctx)
        const parsed = parseSectionPrefs(input)
        if (!parsed.ok) throw new KernelError('invalid_input', parsed.error)
        const widths = parsed.prefs.widths ?? (await deps.port.sections(userId)).widths
        const prefs: SectionPrefs = widths ? { ...parsed.prefs, widths } : parsed.prefs
        await deps.port.setSections(userId, prefs)
        return prefs
      },
    },
    {
      name: 'dashboard.inbox_done',
      module: 'kernel',
      summary:
        'Tick off one item in your Needs you (“Wartet auf dich”) once you have looked at it and answered or acknowledged it as far as you can: it disappears from your dashboard, for you only. It decides nothing — an approval stays pending for whoever decides it, a question stays open for the others. kind + id as listed (approval, decision, question, module). Undo: dashboard.inbox_undone.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_dashboard_inbox_done'),
      inputSchema: doneInput,
      outputSchema: doneOutput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const userId = humanId(ctx)
        const i = doneInput.parse(input)
        await deps.port.markDone(userId, doneKey(i.kind, i.id))
        return { kind: i.kind, id: i.id, done: true }
      },
    },
    {
      name: 'dashboard.inbox_undone',
      module: 'kernel',
      summary: 'Take back a tick in your Needs you (dashboard.inbox_done): the item shows on your dashboard again while it is still open.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_dashboard_inbox_undone'),
      inputSchema: doneInput,
      outputSchema: doneOutput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const userId = humanId(ctx)
        const i = doneInput.parse(input)
        await deps.port.undoDone(userId, doneKey(i.kind, i.id))
        return { kind: i.kind, id: i.id, done: false }
      },
    },
    {
      name: 'dashboard.inbox_done_list',
      module: 'kernel',
      summary: 'The items you ticked off in your Needs you (dashboard.inbox_done): kind + id each.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ items: z.array(z.object({ kind: z.enum(DONE_KINDS), id: z.string() })) }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => ({ items: (await deps.port.doneKeys(humanId(ctx))).flatMap((k) => parseKey(k) ?? []) }),
    },
  ]
}
