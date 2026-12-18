import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { planUsageSchema, type PlanUsage } from '../plan/plan'
import { KernelError } from './errors'

/**
 * The company's plan on our hosting (plan/plan-limits.md): what it includes and how much is used, and
 * the owner's yes to the price of the next person. Settings → Members is a client of these.
 */

export const KERNEL_PLAN_TOOL_NAMES = ['settings.plan_get', 'settings.plan_upgrade'] as const

export type PlanPort = {
  usage(): Promise<PlanUsage>
  /** The owner's email, or null when this person is not the owner. */
  ownerEmail(userId: string): Promise<string | null>
  upgrade(input: { seatCents: number; confirmedBy: string }): Promise<void>
}

const upgradeInput = z.object({ seat_cents: z.number().int().positive() }).strict()

export const PLAN_OWNER_ONLY = 'Only the owner can add people beyond the plan: it costs money every month.'

async function owner(port: PlanPort, ctx: ToolContext): Promise<string> {
  if (ctx.principal.kind !== 'human') throw new KernelError('no_person', 'This runs as a person (the owner); this call runs as no person.')
  const email = await port.ownerEmail(ctx.principal.id)
  if (email === null) throw new KernelError('permission_denied', PLAN_OWNER_ONLY)
  return email
}

export function createPlanTools({ port }: { port: PlanPort }): ToolDescriptor[] {
  return [
    {
      name: 'settings.plan_get',
      module: 'kernel',
      summary:
        'What the company’s hosting plan includes and how much is used: people (and open invites), storage in bytes (files and mail), memories in the company brain, whether AI co-workers, own backups, the CRM and SEO are included, and what each further person costs per month (EUR cents before VAT). max null = no limit; limited false = a self-hosted company without a plan. Owner and admins.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: planUsageSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: () => port.usage(),
    },
    {
      name: 'settings.plan_upgrade',
      module: 'kernel',
      summary:
        'Move the company from Free to Professional so a 3rd person can join. Every person from the 3rd on then costs seat_cents per month (EUR cents before VAT), charged to the card on file once they have joined. seat_cents is nextPerson.seatCents from settings.plan_get, as the owner saw it; another price is refused. Owner only; always waits for the owner’s approval.',
      auditClass: 'mutate',
      approvalRisk: 'external',
      approvalAlways: true,
      activity: () => fact('activity_settings_plan_upgrade'),
      inputSchema: upgradeInput,
      outputSchema: planUsageSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const { seat_cents } = upgradeInput.parse(input)
        await port.upgrade({ seatCents: seat_cents, confirmedBy: await owner(port, ctx) })
        return port.usage()
      },
    },
  ]
}
