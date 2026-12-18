import { fact } from '$lib/i18n/stored-fact'
import type { ToolDescriptor } from './types'
import { z } from 'zod'

/**
 * "Most one answer may cost" (owner, 2026-12-15): the company brain's reply budget per question.
 * Owner and admins read and set it (Settings → AI is a client of these); the durable harness
 * enforces it before every model step of a brain chat turn ($lib/server/agent/question-budget.ts):
 * once a question's cost reaches it, or it used its fixed number of model steps, the next step is
 * the last — the brain answers with what it has and offers to continue.
 */
export const KERNEL_AI_REPLY_BUDGET_TOOL_NAMES = ['settings.ai_reply_budget_get', 'settings.ai_reply_budget_set'] as const

const MODULE_ID = 'kernel'

export const aiReplyBudgetSchema = z.object({
  /** The most one answer may cost, in `currency`. */
  amount: z.number().positive(),
  /** The AI usage overview's currency: EUR where this server invoices eigenInference, else USD (as logged). */
  currency: z.enum(['EUR', 'USD']),
  /** The most model steps one question may take (fixed). */
  maxSteps: z.number().int().positive(),
})
export type AiReplyBudgetView = z.infer<typeof aiReplyBudgetSchema>

const setInputSchema = z
  .object({
    /** The most one answer may cost, in the overview's currency, with at most two decimals. */
    amount: z.number().min(0.01).max(100).multipleOf(0.01),
  })
  .strict()
type SetInput = z.infer<typeof setInputSchema>

/** Live: $lib/server/llm/company-reply-budget-store + the billing env. */
export type AiReplyBudgetPort = {
  read(): Promise<AiReplyBudgetView>
  setAmount(value: number, actorUserId: string): Promise<void>
}

export function createAiReplyBudgetTools(deps: { port: AiReplyBudgetPort }): ToolDescriptor[] {
  return [
    {
      name: 'settings.ai_reply_budget_get',
      module: MODULE_ID,
      summary:
        'Read the company brain’s budget per question: the most one answer may cost (amount, in the AI usage overview’s currency: EUR where eigenInference is invoiced, else USD) and the most model steps one question may take (maxSteps). A question that reaches either gets one last step: the brain answers with what it has and offers to continue.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: aiReplyBudgetSchema,
      permission: { roles: ['admin'] },
      handler: async () => deps.port.read(),
    },
    {
      name: 'settings.ai_reply_budget_set',
      module: MODULE_ID,
      summary:
        'Set the most one answer of the company brain may cost: {amount: 0.01–100 in the AI usage overview’s currency (EUR where eigenInference is invoiced, else USD), two decimals}. Once a question’s cost reaches it, the brain answers with what it has and offers to continue. Waits for a person’s approval in every approval mode.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      approvalAlways: true,
      activity: (input: SetInput) => fact('activity_settings_ai_reply_budget_set', { amount: input.amount.toFixed(2) }),
      inputSchema: setInputSchema,
      outputSchema: aiReplyBudgetSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const { amount } = setInputSchema.parse(input)
        await deps.port.setAmount(amount, ctx.principal.id)
        return deps.port.read()
      },
    },
  ]
}
