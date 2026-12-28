import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'

/**
 * What eigenEnterprise Cloud sees (owner 2026-12-28): the last report this server sent to the hosting, field by
 * field and exactly as it left, and when. A hosted server sends one every minute (ee/src/fleet/agent.ts); a
 * self-hosted one without Cloud sends nothing. Settings → What eigenEnterprise Cloud sees is a client of this tool.
 * Owner and admins.
 */
export const KERNEL_CLOUD_REPORT_TOOL_NAMES = ['kernel.cloud_report'] as const

export const cloudReportSchema = z.object({
  state: z
    .enum(['not_hosted', 'not_sent_yet', 'sent'])
    .describe('not_hosted: this server is not hosted by eigenEnterprise Cloud and sends nothing; not_sent_yet: hosted, but no report has left yet; sent: `report` is the last one.'),
  controlPlane: z.string().nullable().describe('The hosting the reports go to (its https origin); null when not hosted.'),
  sentAt: z.string().nullable().describe('When the last report left this server (ISO time); null when none has.'),
  report: z
    .record(z.string(), z.unknown())
    .nullable()
    .describe('The last report exactly as it was sent (ee/src/fleet/protocol.ts reportV1): every field the hosting got, nothing else.'),
})
export type CloudReportView = z.infer<typeof cloudReportSchema>

/** Live: $lib/server/fleet/cloud-report. */
export type CloudReportPort = { read(): Promise<CloudReportView> }

function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') throw new KernelError('no_person', 'What the hosting sees is read by an admin; this call runs as no person.')
  return ctx.principal.id
}

export function createCloudReportTools({ port }: { port: CloudReportPort }): ToolDescriptor[] {
  return [
    {
      name: 'kernel.cloud_report',
      module: 'kernel',
      summary:
        'What eigenEnterprise Cloud (the hosting) sees of this company: the last report this server sent it, exactly as sent, and when (Settings → What eigenEnterprise Cloud sees). Counts and machine figures only: the version, health, number of people, disk, backups, the hosts and mail domains it routes, AI usage for billing, and how many people were active or signed in per day, server errors and restarts, database and file sizes; never names, email addresses or content. A self-hosted server sends nothing (state not_hosted). Owner and admins.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: cloudReportSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx) => {
        personOf(ctx)
        return port.read()
      },
    },
  ]
}
