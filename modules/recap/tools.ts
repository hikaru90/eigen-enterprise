import type { RecapDeps, RecapMember } from './types'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { memberEnabled, recapTimeZone, runRecapFor } from './run'
import { assertTimeZone, localClock, localInstant, nextDay } from './time'
import { MAX_ATTEMPTS, RECAP_FROM_MINUTES, RECAP_MODULE_ID, RECAP_UNTIL_MINUTES } from './types'

/**
 * The recap's registry tools (the settings card in Settings → Account, the CLI and the agent reach
 * the same): a person's own recap switch and where it is sent from, the company time zone for
 * members without their own (owner/admin), and their own recap now.
 */

const SENDS_FROM = `${String(Math.floor(RECAP_FROM_MINUTES / 60)).padStart(2, '0')}:${String(RECAP_FROM_MINUTES % 60).padStart(2, '0')}`

const settingsSchema = z.object({
  enabled: z.boolean(),
  sendsFrom: z.string(),
  timeZone: z.string().nullable(),
  timeZoneFrom: z.enum(['you', 'company']).nullable(),
  companyTimeZone: z.string().nullable(),
  canSetCompanyTimeZone: z.boolean(),
  last: z.object({ day: z.string(), status: z.enum(['pending', 'sent', 'empty', 'failed']), error: z.string().nullable() }).nullable(),
})
export type RecapSettingsView = z.infer<typeof settingsSchema>

const setInput = z
  .object({
    enabled: z.boolean().optional().describe('Your own daily recap on (true) or off (false).'),
    companyTimeZone: z
      .string()
      .min(1)
      .optional()
      .describe('Owner/admin: the IANA time zone (e.g. Europe/Berlin) the recap uses for members who set none of their own.'),
  })
  .strict()
  .refine((i) => i.enabled !== undefined || i.companyTimeZone !== undefined, {
    message: 'Name something to set: enabled and/or companyTimeZone.',
  })

const runNowOutput = z.discriminatedUnion('status', [
  z.object({ status: z.literal('off') }),
  z.object({ status: z.literal('no_time_zone') }),
  z.object({ status: z.literal('not_due') }),
  z.object({ status: z.literal('already'), day: z.string() }),
  z.object({ status: z.literal('empty'), day: z.string() }),
  z.object({ status: z.literal('sent'), day: z.string(), text: z.string(), push: z.enum(['sent', 'no_device', 'failed']) }),
])

const latestOutput = z.object({
  enabled: z.boolean(),
  timeZone: z.string().nullable(),
  latest: z.object({ day: z.string(), text: z.string(), at: z.string() }).nullable(),
  nextAt: z.string().nullable(),
})
export type RecapLatestView = z.infer<typeof latestOutput>

async function latestOf(d: RecapDeps, ctx: ToolContext): Promise<RecapLatestView> {
  const id = personOf(ctx)
  const [enabled, zone, newest] = await Promise.all([memberEnabled(d, id), recapTimeZone(d, id), d.store.newestSent(id, new Date(0))])
  let nextAt: string | null = null
  if (enabled && zone) {
    const clock = localClock(d.now(), zone.timeZone)
    const today = await d.store.ofDay(id, clock.day)
    // Today's is still to come while it is not done (nor given up) and the morning window is not over.
    const todayDone = today !== null && (today.status !== 'failed' || today.attempts >= MAX_ATTEMPTS) && today.status !== 'pending'
    const day = todayDone || clock.minutes >= RECAP_UNTIL_MINUTES ? nextDay(clock.day) : clock.day
    nextAt = localInstant(day, RECAP_FROM_MINUTES, zone.timeZone).toISOString()
  }
  return {
    enabled,
    timeZone: zone?.timeZone ?? null,
    latest: newest && newest.body !== null ? { day: newest.day, text: newest.body, at: newest.createdAt.toISOString() } : null,
    nextAt,
  }
}

function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') throw new KernelError('permission_denied', 'The daily recap belongs to a person; this call runs as no person.')
  return ctx.principal.id
}

async function memberOf(d: RecapDeps, ctx: ToolContext): Promise<RecapMember> {
  const id = personOf(ctx)
  const member = (await d.members()).find((x) => x.id === id)
  if (!member) throw new KernelError('permission_denied', `No member ${id}: the daily recap is for members of the company.`)
  return member
}

const isAdmin = (ctx: ToolContext) => ctx.principal.roles.includes('admin')

async function settingsOf(d: RecapDeps, ctx: ToolContext): Promise<RecapSettingsView> {
  const id = personOf(ctx)
  const [enabled, zone, companyTimeZone] = await Promise.all([memberEnabled(d, id), recapTimeZone(d, id), d.store.companyTimeZone()])
  const today = zone ? await d.store.ofDay(id, localClock(d.now(), zone.timeZone).day) : null
  const last = today ?? (zone ? await d.store.lastFinishedBefore(id, localClock(d.now(), zone.timeZone).day) : null)
  return {
    enabled,
    sendsFrom: SENDS_FROM,
    timeZone: zone?.timeZone ?? null,
    timeZoneFrom: zone?.from ?? null,
    companyTimeZone,
    canSetCompanyTimeZone: isAdmin(ctx),
    last: last ? { day: last.day, status: last.status, error: last.error } : null,
  }
}

export function createRecapTools(deps: () => Promise<RecapDeps>): ToolDescriptor[] {
  return [
    {
      name: 'recap.settings_get',
      module: RECAP_MODULE_ID,
      summary:
        'Your daily recap (a short summary of what happened since your last one, each morning from 08:00 your time, in the bell and as a push): whether it is on (on by default), the time zone it is sent in and whether that is yours (Settings → Notifications) or the company’s (timeZone null: neither is set, so none is sent), the company time zone, whether you may set it (owner/admin), and your latest recap’s day and status (sent, empty = nothing happened so nothing was sent, failed with its error).',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: settingsSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => settingsOf(await deps(), ctx),
    },
    {
      name: 'recap.settings_set',
      module: RECAP_MODULE_ID,
      summary:
        'Switch your own daily recap on or off (enabled), and/or — owner or admin — set the company time zone (an IANA name like Europe/Berlin) the recap uses for members who set none of their own. Returns your recap settings.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof setInput>) =>
        input.companyTimeZone !== undefined
          ? `Set the company time zone for the daily recap to ${input.companyTimeZone}`
          : input.enabled
            ? 'Switched my daily recap on'
            : 'Switched my daily recap off',
      inputSchema: setInput,
      outputSchema: settingsSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const d = await deps()
        const id = personOf(ctx)
        const i = setInput.parse(input)
        if (i.companyTimeZone !== undefined) {
          if (!isAdmin(ctx)) throw new KernelError('permission_denied', 'Only the owner or an admin sets the company time zone for the recap.')
          let zone: string
          try {
            zone = assertTimeZone(i.companyTimeZone.trim())
          } catch (err) {
            throw new KernelError('invalid_input', err instanceof Error ? err.message : String(err))
          }
          await d.store.setCompanyTimeZone(zone, id, d.now())
        }
        if (i.enabled !== undefined) await d.store.setMemberEnabled(id, i.enabled, d.now())
        return settingsOf(d, ctx)
      },
    },
    {
      name: 'recap.run_now',
      module: RECAP_MODULE_ID,
      summary:
        'Make and send your daily recap now instead of waiting for the morning (still once per day: status already when today’s is done). status sent (with its text and whether a device took the push), empty (nothing happened since your last recap: nothing sent), off (you switched it off), no_time_zone (neither you nor the company set one).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => 'Made my daily recap now',
      inputSchema: z.object({}).strict(),
      outputSchema: runNowOutput,
      // 'owner' kept from the locked contract (core-api.lock.json: the owner's run_now since 0.1.0).
      permission: { roles: ['owner', 'admin', 'member'] },
      handler: async (ctx) => {
        const d = await deps()
        return runRecapFor(d, await memberOf(d, ctx), { force: true })
      },
    },
    {
      name: 'recap.latest',
      module: RECAP_MODULE_ID,
      summary:
        'Your latest daily recap (the dashboard’s Recap section): its day, text and when it was made (latest null: none was sent yet — an empty day sends none), whether your recap is on, its time zone, and when the next one comes (nextAt; null while it is off or no time zone is set). Make one now: recap.run_now; settings: recap.settings_get / recap.settings_set.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: latestOutput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => latestOf(await deps(), ctx),
    },
  ]
}
