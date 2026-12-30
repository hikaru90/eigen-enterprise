/**
 * Every event type the core emits (core-api 1.x, plan/phase-upgrades.md R2):
 * the event half of the contract a module may depend on. `emitKernelEvent`
 * accepts only these types (by type and at runtime), so a new emit site
 * cannot ship an event the contract does not know, and
 * `contracts/core-api.lock.json` snapshots this list.
 *
 * `module` is the emitter (a module id, or `kernel`). `payload` is the event's
 * payload JSON Schema; no event declares one yet, so each records `null`
 * explicitly and the lock says so.
 */
import { PUBLISHED_SHELL } from '../../../contracts/sdk/official/published'

export type CoreEventDefinition = {
  module: string
  payload: null
}

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never
type PublishedEvents = UnionToIntersection<(typeof PUBLISHED_SHELL)[number]['events']>

/**
 * The official modules' events: each declares its own in its published shell contribution
 * (contracts/sdk/official/shell.ts). A type declared twice is a loud error, never a silent overwrite.
 */
function publishedEvents(kernel: Record<string, CoreEventDefinition>): PublishedEvents {
  const out: Record<string, CoreEventDefinition> = {}
  for (const shell of PUBLISHED_SHELL) {
    for (const [type, def] of Object.entries(shell.events as Record<string, CoreEventDefinition>)) {
      if (Object.hasOwn(out, type) || Object.hasOwn(kernel, type)) {
        throw new Error(`event-catalog: ${type} is declared twice (again by ${shell.module})`)
      }
      out[type] = def
    }
  }
  return out as PublishedEvents
}

/** The core's own events (the kernel and the core modules). */
export const KERNEL_EVENTS = {
  // The kernel: tool calls, approvals, the agent runtime and the harness.
  'agent.budget_exceeded': { module: 'kernel', payload: null },
  'agent.dispatched': { module: 'kernel', payload: null },
  'agent.replied': { module: 'kernel', payload: null },
  'agent.stopped': { module: 'kernel', payload: null },
  'agent.turn_superseded': { module: 'kernel', payload: null },
  'approval.auto_approved': { module: 'kernel', payload: null },
  // A person or an agent decided an approval request: { approvalId, tool, decision ('approved' | 'denied'), requestedBy, decidedBy }.
  'approval.decided': { module: 'kernel', payload: null },
  'approval.mode_changed': { module: 'kernel', payload: null },
  'harness.turn_failed': { module: 'kernel', payload: null },
  'tool.executed': { module: 'kernel', payload: null },
  // Company settings: privacy mode switched (settings.privacy_mode_set, phase-privacy-mode.md P1).
  'settings.privacy_mode_changed': { module: 'kernel', payload: null },
  // The module host (plan/phase-upgrades-u2.md §4.6): the company's own modules.
  'module.deployed': { module: 'kernel', payload: null },
  'module.failed': { module: 'kernel', payload: null },
  'module.published': { module: 'kernel', payload: null },
  'module.recovered': { module: 'kernel', payload: null },
  'module.removed': { module: 'kernel', payload: null },
  'module.switched_off': { module: 'kernel', payload: null },
  'module.switched_on': { module: 'kernel', payload: null },
  // The orchestrator: journeys and the agent's repo hands.
  'journey.abandoned': { module: 'orchestrator', payload: null },
  'journey.completed': { module: 'orchestrator', payload: null },
  'repo.command_run': { module: 'orchestrator', payload: null },
  'repo.file_written': { module: 'orchestrator', payload: null },
  'repo.merged': { module: 'orchestrator', payload: null },
  'repo.verify_failed': { module: 'orchestrator', payload: null },
  'repo.worktree_created': { module: 'orchestrator', payload: null },
  // A person gave a co-worker its browser back (signed in or not): { coworkerId }.
  'browser.handed_back': { module: 'orchestrator', payload: null },
  // Backups.
  'backup.alert': { module: 'backups', payload: null },
  'backup.run_failed': { module: 'backups', payload: null },
  'backup.run_succeeded': { module: 'backups', payload: null },
  // Members: access grants, groups, open join.
  'access.grants_set': { module: 'members', payload: null },
  'members.group_created': { module: 'members', payload: null },
  'members.group_deleted': { module: 'members', payload: null },
  'members.group_updated': { module: 'members', payload: null },
  'members.open_join_changed': { module: 'members', payload: null },
  // The interaction ledger (plan/phase-crm.md §3.1): a newly stored interaction (id, kind, direction, occurredAt, addresses).
  'interactions.recorded': { module: 'members', payload: null },
  // An assigned task passed its due day while open: { taskId, assigneeId }, once per task and due day.
  'tasks.overdue': { module: 'memory', payload: null },
  // Chat gateway (Telegram).
  'gateway.telegram.denied': { module: 'chat-gateway', payload: null },
  'gateway.telegram.message': { module: 'chat-gateway', payload: null },
  // Email (the inbox's mailboxes).
  'email.mailbox_alias_added': { module: 'email', payload: null },
  'email.mailbox_alias_removed': { module: 'email', payload: null },
  'email.mailbox_address_changed': { module: 'email', payload: null },
  'email.mailbox_deleted': { module: 'email', payload: null },
  'email.mailbox_assigned': { module: 'email', payload: null },
  'email.mailbox_disabled': { module: 'email', payload: null },
  'email.mailbox_enabled': { module: 'email', payload: null },
  'email.mailbox_owner_changed': { module: 'email', payload: null },
  'email.mailbox_ai_set': { module: 'email', payload: null },
  'email.catch_all_set': { module: 'email', payload: null },
  // A mail stayed in a shared mailbox's Inbox after the spam sort: { messageId, threadId, mailboxId }. Never a personal mailbox's.
  'email.shared_mail_received': { module: 'email', payload: null },
  // Email: campaigns (modules/email/platform/campaigns/events.ts), for the activity trail and webhooks.
  'email.campaign_created': { module: 'email', payload: null },
  'email.campaign_updated': { module: 'email', payload: null },
  'email.campaign_deleted': { module: 'email', payload: null },
  'email.campaign_scheduled': { module: 'email', payload: null },
  'email.campaign_started': { module: 'email', payload: null },
  'email.campaign_paused': { module: 'email', payload: null },
  'email.campaign_resumed': { module: 'email', payload: null },
  'email.campaign_sent': { module: 'email', payload: null },
  'email.campaign_mail_sent': { module: 'email', payload: null },
  'email.campaign_mail_suppressed': { module: 'email', payload: null },
  'email.campaign_mail_failed': { module: 'email', payload: null },
  'email.campaign_mail_delivered': { module: 'email', payload: null },
  'email.campaign_mail_opened': { module: 'email', payload: null },
  'email.campaign_mail_clicked': { module: 'email', payload: null },
  'email.campaign_mail_bounced': { module: 'email', payload: null },
  'email.campaign_mail_complained': { module: 'email', payload: null },
  'email.campaign_mail_unsubscribed': { module: 'email', payload: null },
} as const satisfies Record<string, CoreEventDefinition>

export const CORE_EVENTS = {
  ...KERNEL_EVENTS,
  ...publishedEvents(KERNEL_EVENTS),
} as const satisfies Record<string, CoreEventDefinition>

export type CoreEventType = keyof typeof CORE_EVENTS

export function isCoreEventType(type: string): type is CoreEventType {
  return Object.hasOwn(CORE_EVENTS, type)
}
