import { WEBSITE_MODULE_ID } from '../manifest'
import { z } from 'zod'
import type { ModuleEe, ServerPoolStats, ToolDescriptor } from 'eigen-sdk/official'
import { hostnameSchema } from 'eigen-sdk/official/hostname'
import { AppUserError } from '../apps/contract'
import { liveEe, liveEeFailureOf, liveRequireHuman, liveServer, type EeFailureOf, type RequireHuman } from '../live'

/**
 * Kernel descriptors over ee's control API. Reads are open to the agent;
 * every mutation is human-only (plan/phase-substrate.md D11): the agent reads
 * text an attacker can influence (repos, logs, webhooks), so it never gets to
 * change the box on the strength of it. Commits in the company repo carry the
 * human principal as author.
 */

export type SubstrateToolDeps = {
  client?: ModuleEe
  /** The app's DB pools now (request + background); default: ctx.server's pools. */
  pools?: () => Promise<ServerPoolStats[]>
  eeFailureOf?: EeFailureOf
  requireHuman?: RequireHuman
}

const livePools = (): Promise<ServerPoolStats[]> => liveServer().pools()

const WATCHDOG_EVENTS = new Set(['workload.watchdog_restarted', 'workload.watchdog_restart_failed', 'workload.watchdog_backoff'])
/** How many of the newest watchdog events the health read shows. */
const HEALTH_RESTARTS = 10

/** The one hostname rule (eigen-sdk/official/hostname). */
const HOST = hostnameSchema

const domainAddInput = z.object({
  host: HOST,
  role: z.enum(['public', 'console', 'app']),
  /** The workload the host serves; eigenEnterprise itself is "os". */
  workload: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/).default('os'),
})
const domainRemoveInput = z.object({ host: HOST })
const appRemoveInput = z.object({ name: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/) })
const secretSetInput = z.object({
  workload: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  name: z.string().regex(/^[A-Z_][A-Z0-9_]*$/),
  value: z.string().min(1),
})

export function createSubstrateTools(deps: SubstrateToolDeps = {}): ToolDescriptor[] {
  const client = deps.client ?? liveEe()
  const pools = deps.pools ?? livePools
  const unavailable = (err: unknown): string | null => {
    const failure = (deps.eeFailureOf ?? liveEeFailureOf)(err)
    return failure?.kind === 'unavailable' ? failure.message : null
  }
  const requireHuman = deps.requireHuman ?? liveRequireHuman

  return [
    {
      name: 'substrate.status',
      module: WEBSITE_MODULE_ID,
      summary:
        'What runs on this server: domains, workloads (eigenEnterprise and apps), what is live, recent deploy events. Reports managed:false when not running under ee.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: { roles: ['admin', 'agent'] },
      handler: async () => {
        try {
          return { managed: true as const, ...(await client.status()) }
        } catch (err) {
          const reason = unavailable(err)
          if (reason !== null) return { managed: false as const, reason }
          throw err
        }
      },
    },
    {
      name: 'substrate.health',
      module: WEBSITE_MODULE_ID,
      summary:
        'How the server is doing (owner/admin, read only): the app\'s database pools (request and background: in use / max / waiting), the last restarts of a hung slot by ee\'s watchdog, and each workload\'s live slot and last error from ee. Reports managed:false for the ee part when not running under ee (the pools are still shown).',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: { roles: ['admin'] },
      handler: async () => {
        const poolView = (await pools()).map((p) => ({ pool: p.pool, inUse: p.inUse, max: p.size, waiting: p.waiting }))
        let status
        try {
          status = await client.status()
        } catch (err) {
          const reason = unavailable(err)
          if (reason !== null) return { pools: poolView, managed: false as const, reason }
          throw err
        }
        const watchdog: Array<{ time: string; type: string; workload: string; message: string }> = []
        for (const w of status.workloads) {
          for (const e of (await client.events(w.name)).events) {
            if (WATCHDOG_EVENTS.has(e.type)) watchdog.push({ time: e.time, type: e.type, workload: e.workload ?? w.name, message: e.message })
          }
        }
        watchdog.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0))
        return {
          pools: poolView,
          managed: true as const,
          lastReconcileError: status.lastReconcileError,
          slots: status.workloads.map((w) => ({ workload: w.name, live: w.live, lastError: w.lastError })),
          watchdog: watchdog.slice(0, HEALTH_RESTARTS),
        }
      },
    },
    {
      name: 'substrate.backup_status',
      module: WEBSITE_MODULE_ID,
      summary:
        'Backups of this company (read only): whether they are set up, the bucket (no keys), schedule, retention, health (ok, running, failed, missing) and the last runs with size, duration and errors. Setting backups up or changing them is the owner\'s job in Settings → Backups — never the agent\'s. Reports managed:false when not running under ee.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: { roles: ['admin', 'agent'] },
      handler: async () => {
        try {
          return { managed: true as const, ...(await client.backups()) }
        } catch (err) {
          const reason = unavailable(err)
          if (reason !== null) return { managed: false as const, reason }
          throw err
        }
      },
    },
    {
      name: 'substrate.domain_add',
      module: WEBSITE_MODULE_ID,
      summary:
        'Point a domain at this server (human only). role "public" = the public website, "console" = this app, "app" = another deployed app. DNS must already point here.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof domainAddInput>) => `Pointed the domain ${input.host} at this server`,
      inputSchema: domainAddInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const author = requireHuman(ctx, 'substrate.domain_add')
        const i = domainAddInput.parse(input)
        return client.addDomain({ ...i, author })
      },
    },
    {
      name: 'substrate.domain_remove',
      module: WEBSITE_MODULE_ID,
      summary: 'Remove a domain from this server (human only). The console host cannot be removed.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof domainRemoveInput>) => `Removed the domain ${input.host} from this server`,
      inputSchema: domainRemoveInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const author = requireHuman(ctx, 'substrate.domain_remove')
        return client.removeDomain({ ...domainRemoveInput.parse(input), author })
      },
    },
    {
      name: 'substrate.app_remove',
      module: WEBSITE_MODULE_ID,
      summary: 'Stop and remove a deployed app and its domains (human only). System workloads cannot be removed.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof appRemoveInput>) => `Removed the app “${input.name}” from this server`,
      inputSchema: appRemoveInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const author = requireHuman(ctx, 'substrate.app_remove')
        return client.removeApp({ ...appRemoveInput.parse(input), author })
      },
    },
    {
      name: 'substrate.secret_set',
      module: WEBSITE_MODULE_ID,
      summary: "Set a secret for a deployed app (human only). Values are write-only: they can never be read back.",
      auditClass: 'mutate',
      // Names the secret, never its value.
      activity: (input: z.infer<typeof secretSetInput>) =>
        `Set the secret ${input.name} for the app “${input.workload}”`,
      inputSchema: secretSetInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const author = requireHuman(ctx, 'substrate.secret_set')
        const i = secretSetInput.parse(input)
        if (i.name === 'EE_API_KEY' || i.name === 'EE_API_URL') {
          throw new AppUserError(
            `${i.name} is set by the server itself. To let the app send email, use its "Allow this app to send email" switch.`,
          )
        }
        const r = await client.setSecret({ ...i, author })
        return { ok: true, name: i.name, workload: i.workload, reconcileError: r.reconcileError }
      },
    },
  ]
}
