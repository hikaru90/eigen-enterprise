import { fact } from '$lib/i18n/stored-fact'
import type { ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'

/**
 * The company's monthly eigenInference limit in EUR (owner, 2026-12-07): owner and admins read and
 * set it (Settings → AI is a client of these). The gateway enforces it
 * ($lib/server/llm/company-monthly-limit.ts) for everyone, AI co-workers included.
 */
export const KERNEL_AI_MONTHLY_LIMIT_TOOL_NAMES = ['settings.ai_monthly_limit_get', 'settings.ai_monthly_limit_set'] as const

const MODULE_ID = 'kernel'

export const aiMonthlyLimitSchema = z.object({
  /** EUR (net) per UTC calendar month; null = no limit, or AI off when budgetRequired. */
  limitEur: z.number().positive().nullable(),
  /** The company is on a hosted plan: without a limit its AI is off (nothing is spent before somebody set a budget). */
  budgetRequired: z.boolean(),
  /** What eigenInference is invoiced at this month so far; null = this server does not invoice AI in EUR, so no limit can be set. */
  spentEur: z.number().nonnegative().nullable(),
  /** When the count starts again: the 1st of next month, midnight UTC (ISO). */
  resetsAt: z.string(),
})
export type AiMonthlyLimitView = z.infer<typeof aiMonthlyLimitSchema>

const setInputSchema = z
  .object({
    /** EUR (net) per month with at most two decimals, or null to remove the limit. */
    limit_eur: z.number().min(0.01).max(1_000_000).multipleOf(0.01).nullable(),
  })
  .strict()
type SetInput = z.infer<typeof setInputSchema>

/** Live: $lib/server/llm/company-monthly-limit. */
export type AiMonthlyLimitPort = {
  read(): Promise<AiMonthlyLimitView>
  setLimitEur(value: number | null, actorUserId: string): Promise<void>
}

export function createAiMonthlyLimitTools(deps: { port: AiMonthlyLimitPort }): ToolDescriptor[] {
  return [
    {
      name: 'settings.ai_monthly_limit_get',
      module: MODULE_ID,
      summary:
        'Read the company’s monthly eigenInference limit in EUR (limitEur, null = none; with budgetRequired, null = AI is off until one is set), what this month is invoiced at so far (spentEur; null = this server does not invoice AI in EUR) and when the count starts again.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: aiMonthlyLimitSchema,
      permission: { roles: ['admin'] },
      handler: async () => deps.port.read(),
    },
    {
      name: 'settings.ai_monthly_limit_set',
      module: MODULE_ID,
      summary:
        'Set the company’s monthly eigenInference limit: {limit_eur: EUR (net) per UTC calendar month, or null to remove it (on a hosted plan that switches AI off)}. Once the month’s invoiced AI reaches it, every AI call is refused until the 1st, for everyone and every AI co-worker. Waits for a person’s approval in every approval mode.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      approvalAlways: true,
      activity: (input: SetInput) =>
        input.limit_eur === null
          ? fact('activity_settings_ai_monthly_limit_set_removed')
          : fact('activity_settings_ai_monthly_limit_set', { amount: input.limit_eur.toFixed(2) }),
      inputSchema: setInputSchema,
      outputSchema: aiMonthlyLimitSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const { limit_eur } = setInputSchema.parse(input)
        if (limit_eur !== null && (await deps.port.read()).spentEur === null) {
          throw new KernelError('invalid_input', 'This server does not invoice AI in EUR (EE_AI_BILLING_* is not set), so a monthly limit cannot be counted.')
        }
        await deps.port.setLimitEur(limit_eur, ctx.principal.id)
        return deps.port.read()
      },
    },
  ]
}
