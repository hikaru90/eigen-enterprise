import { fact } from '$lib/i18n/stored-fact'
import type { CoreEventType } from './event-catalog'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'

/**
 * Privacy mode (phase-privacy-mode.md P1/P2): a company-wide switch that hides people's personal
 * data from everyone who looks. Only the owner or an admin reads it (settings.privacy_mode_get) or
 * switches it (settings.privacy_mode_set) — no Settings toggle (owner, 2026-12-14); Settings →
 * Members shows a read-only line while it is on. With it on, every human member not named in
 * `shown_people` is a hidden person ($lib/server/privacy holds the rule). Every switch waits for a
 * person's approval and is audited as `settings.privacy_mode_changed`.
 */

export const KERNEL_PRIVACY_MODE_TOOL_NAMES = ['settings.privacy_mode_get', 'settings.privacy_mode_set'] as const

export const KERNEL_PRIVACY_MODE_MODULE_ID = 'kernel'

/** The event every switch is audited as (src/lib/kernel/event-catalog.ts). */
export const PRIVACY_MODE_CHANGED: CoreEventType = 'settings.privacy_mode_changed'

/** A member as the tools need them: who, their sign-in address, and person or AI co-worker. */
export type PrivacyModeMember = { id: string; name: string; email: string; kind: 'human' | 'coworker' }

/** The stored setting (company_privacy). */
export type PrivacyModeSetting = { on: boolean; shownUserIds: readonly string[] }

/** Server-side reads and writes behind the tools (live: $lib/server/privacy/live + the members store). */
export type PrivacyModePort = {
  read(): Promise<PrivacyModeSetting>
  /** The company's current members (people and AI co-workers), with their real addresses. */
  members(): Promise<PrivacyModeMember[]>
  write(setting: PrivacyModeSetting, actorId: string): Promise<void>
  /** Records the switch as a kernel event (`settings.privacy_mode_changed`). */
  audit(event: { type: CoreEventType; principalId: string; payload: Record<string, unknown> }): Promise<void>
}

export type PrivacyModeToolDeps = { port: PrivacyModePort }

const shownPersonSchema = z.object({ id: z.string(), name: z.string(), email: z.string() })

export const privacyModeViewSchema = z.object({
  /** Whether privacy mode is on. */
  on: z.boolean(),
  /** The members who stay shown while it is on (real names and addresses: owner and admins only). */
  shownPeople: z.array(shownPersonSchema),
})
export type PrivacyModeView = z.infer<typeof privacyModeViewSchema>

const setInputSchema = z
  .object({
    /** true: privacy mode on; false: off. */
    on: z.boolean(),
    /**
     * The members who stay shown, by their sign-in address (members.list). Omitted: the list stays
     * as it is. An empty list: everyone but AI co-workers is hidden.
     */
    shown_people: z.array(z.string().trim().min(3).max(320)).max(500).optional(),
  })
  .strict()
type SetInput = z.infer<typeof setInputSchema>

/** The person behind the call: the owner or an admin themselves, or the brain acting as them — never a bare agent. */
function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError('permission_denied', 'Only the owner or an admin can switch privacy mode; this call names no person.')
  }
  return ctx.principal.id
}

/** The shown list as the tools return it: current members only, in the members' order. */
function viewOf(setting: PrivacyModeSetting, members: readonly PrivacyModeMember[]): PrivacyModeView {
  const shown = new Set(setting.shownUserIds)
  return {
    on: setting.on,
    shownPeople: members.filter((m) => shown.has(m.id)).map((m) => ({ id: m.id, name: m.name, email: m.email })),
  }
}

/**
 * The user ids of the named addresses. An address no member signs in with, or one of an AI
 * co-worker (never hidden, so never "shown"), is refused with every offending address named.
 */
export function resolveShownPeople(addresses: readonly string[], members: readonly PrivacyModeMember[]): string[] {
  const byAddress = new Map(members.map((m) => [m.email.trim().toLowerCase(), m]))
  const unknown: string[] = []
  const coworkers: string[] = []
  const ids: string[] = []
  for (const address of addresses) {
    const member = byAddress.get(address.trim().toLowerCase())
    if (!member) unknown.push(address)
    else if (member.kind === 'coworker') coworkers.push(address)
    else if (!ids.includes(member.id)) ids.push(member.id)
  }
  if (unknown.length > 0) {
    throw new KernelError(
      'invalid_input',
      `No member signs in with ${unknown.join(', ')}. shown_people takes members' sign-in addresses (members.list lists them).`,
    )
  }
  if (coworkers.length > 0) {
    throw new KernelError(
      'invalid_input',
      `${coworkers.join(', ')} ${coworkers.length === 1 ? 'is an AI co-worker' : 'are AI co-workers'}: co-workers are never hidden, so they cannot be named in shown_people.`,
    )
  }
  return ids
}

export function createPrivacyModeTools(deps: PrivacyModeToolDeps): ToolDescriptor[] {
  return [
    {
      name: 'settings.privacy_mode_get',
      module: KERNEL_PRIVACY_MODE_MODULE_ID,
      summary:
        'Read privacy mode (owner and admins): {on, shownPeople: [{id, name, email}]}. While it is on, no member email address is shown where people are listed or picked, and every person not in shownPeople appears as "Hidden person" (no picture) and is left out of people lists, for everyone. AI co-workers are never hidden; members.list and Settings → Members stay real.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: privacyModeViewSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx) => {
        personOf(ctx)
        const [setting, members] = await Promise.all([deps.port.read(), deps.port.members()])
        return viewOf(setting, members)
      },
    },
    {
      name: 'settings.privacy_mode_set',
      module: KERNEL_PRIVACY_MODE_MODULE_ID,
      summary:
        'Switch privacy mode for the whole company (owner and admins): {on: true|false, shown_people?: members\' sign-in addresses who stay shown (omitted: unchanged)}. On: nobody sees member email addresses in people lists and pickers, and every human member not shown appears as "Hidden person" without a picture and is left out of people lists. AI co-workers are never hidden and cannot be named. Waits for a person\'s approval in every approval mode.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      approvalAlways: true,
      activity: (input: SetInput, output: unknown) => {
        if (!input.on) return fact('activity_settings_privacy_mode_set_off')
        const shown = (output as PrivacyModeView | undefined)?.shownPeople.length
        if (shown === undefined) return fact('activity_settings_privacy_mode_set_on')
        return shown === 1
          ? fact('activity_settings_privacy_mode_set_on_one', { count: shown })
          : fact('activity_settings_privacy_mode_set_on_many', { count: shown })
      },
      inputSchema: setInputSchema,
      outputSchema: privacyModeViewSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const actor = personOf(ctx)
        const { on, shown_people } = setInputSchema.parse(input)
        const [before, members] = await Promise.all([deps.port.read(), deps.port.members()])
        const shownUserIds = shown_people === undefined ? [...before.shownUserIds] : resolveShownPeople(shown_people, members)
        const next: PrivacyModeSetting = { on, shownUserIds }
        await deps.port.write(next, actor)
        await deps.port.audit({
          type: PRIVACY_MODE_CHANGED,
          principalId: actor,
          payload: { on, shownUserIds, was: { on: before.on, shownUserIds: [...before.shownUserIds] } },
        })
        return viewOf(next, members)
      },
    },
  ]
}
