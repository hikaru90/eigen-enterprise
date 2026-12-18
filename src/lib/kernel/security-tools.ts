import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { SECURITY_CHECKS, securityStatusSchema, type SecurityCheckId, type SecurityView } from '$lib/security/types'
import { KernelError } from './errors'

/**
 * Settings → Security as tools, for the owner and admins: the last result of the read-only checks
 * of this company's own install, a run now, and accepting a finding that is on purpose. The page
 * and the dashboard section are clients of these.
 */
export const KERNEL_SECURITY_TOOL_NAMES = ['security.status', 'security.check_now', 'security.accept', 'security.undo_accept'] as const

/** Live: $lib/server/security/live. */
export type SecurityPort = {
  /** In the person's language. */
  status(userId: string): Promise<SecurityView>
  /** False while another run is going on. */
  run(): Promise<boolean>
  /** False when there is no open finding to accept (for undo: no accepted one). */
  accept(id: SecurityCheckId, by: string, note: string): Promise<boolean>
  undoAccept(id: SecurityCheckId, by: string): Promise<boolean>
}

const checkId = z.enum(SECURITY_CHECKS).describe('The check’s id from security.status.')
const acceptInput = z.object({ check_id: checkId, note: z.string().trim().min(1).max(500).describe('Why this is on purpose; the other admins read it.') }).strict()
const undoInput = z.object({ check_id: checkId }).strict()

function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') throw new KernelError('no_person', 'Security is read and decided by an admin; this call runs as no person.')
  return ctx.principal.id
}

export function createSecurityTools({ port }: { port: SecurityPort }): ToolDescriptor[] {
  return [
    {
      name: 'security.status',
      module: 'kernel',
      summary:
        'The last security checks of this company’s own install (Settings → Security; read-only checks, once a day): counts by status, and per check its id, status (critical, attention, unknown = could not check, which is never ok, ok), what was found, why it matters, what to do and the page that fixes it, since when it is open and who accepted it; then the history of findings. There is no score: the checks see only what they list. Owner and admins.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: securityStatusSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx) => port.status(personOf(ctx)),
    },
    {
      name: 'security.check_now',
      module: 'kernel',
      summary: 'Run the security checks of this company’s own install now (read-only: nothing is attacked, scanned or changed) and answer as security.status does. Refused while a run is going on. Owner and admins.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_security_check_now'),
      inputSchema: z.object({}).strict(),
      outputSchema: securityStatusSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx) => {
        const userId = personOf(ctx)
        if (!(await port.run())) throw new KernelError('run_in_progress', 'The security checks are already running. Read security.status in a minute.')
        return port.status(userId)
      },
    },
    {
      name: 'security.accept',
      module: 'kernel',
      summary:
        'Accept an open security finding as on purpose, with a note: it no longer counts as open and is listed under accepted. It opens again by itself when something is added to it or it gets worse. Waits for a person’s approval in every approval mode. Undo: security.undo_accept.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      approvalAlways: true,
      activity: (input: z.infer<typeof acceptInput>) => fact('activity_security_accept', { check: input.check_id }),
      inputSchema: acceptInput,
      outputSchema: securityStatusSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const userId = personOf(ctx)
        const i = acceptInput.parse(input)
        if (!(await port.accept(i.check_id, userId, i.note))) throw new KernelError('invalid_input', `${i.check_id} has no open finding to accept (security.status lists them).`)
        return port.status(userId)
      },
    },
    {
      name: 'security.undo_accept',
      module: 'kernel',
      summary: 'Take back the acceptance of a security finding (security.accept): it counts as open again.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof undoInput>) => fact('activity_security_undo_accept', { check: input.check_id }),
      inputSchema: undoInput,
      outputSchema: securityStatusSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const userId = personOf(ctx)
        const i = undoInput.parse(input)
        if (!(await port.undoAccept(i.check_id, userId))) throw new KernelError('invalid_input', `${i.check_id} is not accepted (security.status lists the accepted ones).`)
        return port.status(userId)
      },
    },
  ]
}
