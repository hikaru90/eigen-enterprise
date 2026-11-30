import { z } from 'zod'
import type { ToolDescriptor } from '$lib/kernel/types'
import { runDailyRecap } from './schedule'
import { resolveRecapDeps, type RecapDepsSource } from './types'

const runNowInput = z.object({}).strict()

/** `recap.run_now`: run the daily recap immediately (owner/admin testing path). */
export function createRecapRunNowTool(deps: RecapDepsSource): ToolDescriptor {
  return {
    name: 'recap.run_now',
    module: 'recap',
    summary:
      'Run the company recap immediately: summarize the last 24h of kernel events and deliver the summary to allowlisted Telegram owner chats.',
    auditClass: 'mutate',
    activity: () => 'Ran the company recap',
    inputSchema: runNowInput,
    permission: { roles: ['owner', 'admin'] },
    handler: async (_ctx, input) => {
      runNowInput.parse(input)
      return runDailyRecap(await resolveRecapDeps(deps), new Date())
    },
  }
}
