import { z } from 'zod'
import { fact } from '$lib/i18n/stored-fact'
import type { ToolDescriptor } from '$lib/kernel/types'
import { EMAIL_MODULE_ID } from '../../manifest'
import type { MailAnalyticsService } from './service'
import { MAIL_KIND_FILTERS } from './series'

/**
 * Mail analytics and the email queue as registry tools (the Transactional and Marketing overviews, Setup ›
 * Logs' queue panel; ui-parity): Owlery's dashboard numbers and worker status for the `ee` CLI, MCP and the
 * agent. Counts only — never an address of a recipient.
 */

export type EmailAnalyticsToolDeps = { analytics?: () => MailAnalyticsService }

const ROLES = { roles: ['admin', 'agent'] }

/** ANALYTICS_PERIODS. */
const period = z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30)

export function createEmailAnalyticsTools(deps: EmailAnalyticsToolDeps = {}): ToolDescriptor[] {
  const analytics = async (): Promise<MailAnalyticsService> => {
    if (deps.analytics) return deps.analytics()
    const { mailAnalytics } = await import('./service')
    return mailAnalytics()
  }

  const series = z
    .object({
      days: period,
      kind: z.enum(MAIL_KIND_FILTERS).default('all'),
      sender: z.email().optional(),
      domain: z.string().min(1).max(253).optional(),
    })
    .strict()
  const senders = z.object({ days: period, kind: z.enum(MAIL_KIND_FILTERS).default('all') }).strict()
  const reputation = z
    .object({ kind: z.enum(MAIL_KIND_FILTERS).default('all'), sender: z.email().optional(), domain: z.string().min(1).max(253).optional() })
    .strict()
  const retry = z.object({ jobId: z.uuid().optional() }).strict()

  return [
    {
      name: 'email.analytics_time_series',
      module: EMAIL_MODULE_ID,
      summary:
        'Mail per day over the last 7, 30 or 90 days: sent, delivered, opened, clicked, bounced, complained, with the totals. Narrow by kind (transactional / marketing), one sender address or a sender domain.',
      auditClass: 'read',
      inputSchema: series,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = series.parse(input)
        return (await analytics()).timeSeries({
          days: p.days,
          kind: p.kind,
          ...(p.sender ? { sender: p.sender } : {}),
          ...(p.domain ? { domain: p.domain } : {}),
        })
      },
    },
    {
      name: 'email.analytics_senders',
      module: EMAIL_MODULE_ID,
      summary: 'The same totals per sender address over the period, busiest first; optionally one kind of mail.',
      auditClass: 'read',
      inputSchema: senders,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = senders.parse(input)
        return (await analytics()).senders({ days: p.days, kind: p.kind })
      },
    },
    {
      name: 'email.analytics_reputation',
      module: EMAIL_MODULE_ID,
      summary:
        'All-time delivered mails, hard-bounced and complaining recipients, and the bounce and complaint rate per delivered mail (in percent). Amazon judges the account on these (see email.reputation_get for the current verdict).',
      auditClass: 'read',
      inputSchema: reputation,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const p = reputation.parse(input)
        return (await analytics()).reputation({
          kind: p.kind,
          ...(p.sender ? { sender: p.sender } : {}),
          ...(p.domain ? { domain: p.domain } : {}),
        })
      },
    },
    {
      name: 'email.queue_status',
      module: EMAIL_MODULE_ID,
      summary:
        "The email job queue (scheduled sends, flow steps, webhook deliveries): running, paused or offline (no background tick for 2 minutes), the last tick, jobs pending / running / failed per kind, and the latest failures with their error.",
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await analytics()).status(),
    },
    {
      name: 'email.queue_pause',
      module: EMAIL_MODULE_ID,
      summary: 'Pause the email job queue: scheduled sends, flow steps and webhook deliveries wait (nothing is lost) until it is resumed.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_queue_pause'),
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async (ctx) => (await analytics()).pause(ctx.principal.id),
    },
    {
      name: 'email.queue_resume',
      module: EMAIL_MODULE_ID,
      summary: 'Resume the email job queue; waiting jobs run on the next background tick.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_queue_resume'),
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await analytics()).resume(),
    },
    {
      name: 'email.queue_retry_failed',
      module: EMAIL_MODULE_ID,
      summary: 'Run failed email jobs again from the first attempt: one (jobId from email.queue_status) or all of them.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof retry>) => fact(input.jobId ? 'activity_email_queue_retry_failed_one' : 'activity_email_queue_retry_failed'),
      inputSchema: retry,
      permission: ROLES,
      handler: async (_ctx, input) => ({ retried: await (await analytics()).retryFailed(retry.parse(input).jobId) }),
    },
  ]
}
