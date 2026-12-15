import type { ToolDescriptor } from './types'
import { z } from 'zod'
import { aiCreditViewSchema, type AiCreditView } from '$lib/ai-usage/credit'

/**
 * The company's prepaid AI credit, to read (Settings → AI). Buying is a person's click on a price and has no
 * tool on purpose: an agent must never spend money.
 */
export const KERNEL_AI_CREDIT_TOOL_NAMES = ['settings.ai_credit_get'] as const

export type AiCreditPort = { current(): Promise<AiCreditView | null> }

export function createAiCreditTools({ port }: { port: AiCreditPort }): ToolDescriptor[] {
  return [
    {
      name: 'settings.ai_credit_get',
      module: 'kernel',
      summary:
        'Read the company’s prepaid eigenInference credit: leftEur (0 = AI is off until the owner buys more in Settings → AI), paidEur (everything bought so far) and the steps it is sold in. credit null = this company has none (self-hosted, its own key, or billed by contract). When the company also buys SEO data from eigenEnterprise (DataForSEO through eigenEnterprise Cloud, paid from the same credit), aiUsedEur and dataUsedEur say what each has used of it. Nothing is ever bought automatically, and no tool can buy it.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ credit: aiCreditViewSchema.nullable() }),
      permission: { roles: ['admin'] },
      handler: async () => ({ credit: await port.current() }),
    },
  ]
}
