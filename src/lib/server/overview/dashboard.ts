import { defaultMemberNames } from '$lib/server/agent-runs/source'
import { and, desc, eq, ne, sql } from 'drizzle-orm'
import type { Inbox } from '$lib/dashboard/inbox'
import { withoutDone } from '$lib/dashboard/needs-you-done'
import type { DashboardReady } from '$lib/dashboard/ready'
import type { SectionPrefs } from '$lib/dashboard/sections'
import type { DecisionQuestionView } from '$lib/kernel/decision-tools'
import type { ModuleNotice } from '$lib/kernel/module-host/notices'
import type { PatternToolView } from '$lib/kernel/pattern-tools'
import type { CoworkerNotice } from '$lib/ports/coworkers'
import { getUserRole, isAdminRole } from '$lib/server/auth/user-role'
import { backupNotice, type BackupNotice } from '$lib/server/backups/health'
import { appKernel } from '$lib/server/boot'
import { getDoneKeys } from '$lib/server/dashboard/port'
import { getDb } from '$lib/server/db'
import { kernelEvents } from '$lib/server/db/kernel.schema'
import { needsYouDecisionQuestions } from '$lib/server/decisions/live'
import { EeClient, SubstrateUnavailableError } from '$lib/server/ee/client'
import { assignedTaskDeps } from '$lib/server/memory/assigned-tasks/live'
import { needsYouTasks, type NeedsYouTasks } from '$lib/server/memory/assigned-tasks/service'
import { reminderDeps } from '$lib/server/memory/reminders/live'
import { needsYouReminders, type ReminderView } from '$lib/server/memory/reminders/service'
import { teamQuestionDeps } from '$lib/server/memory/team-questions/live'
import { listQuestions, type TeamQuestionView } from '$lib/server/memory/team-questions/service'
import { buildOverview, type Overview } from '$lib/server/overview/overview'
import { humanContext, overviewResultSources } from '$lib/server/overview/sources'
import { dashboardPatterns } from '$lib/server/patterns/dashboard-read'
import { updateNotice, type UpdateNotice } from '$lib/server/settings/update-notice'
import { liveModuleNotices } from '../../core-modules/company-modules/notices-live'
import { coworkerNoticesFor } from './coworker-notices'

/** How many recent agent actions the dashboard shows; Assistant › Activity holds the rest. */
const RECENT_ACTIONS = 10

export type Dashboard = {
  overview: Overview
  /** The owner's nightly-backup problem, if any (plan/phase-backups.md). */
  backup: BackupNotice | null
  /** The owner's failed or rolled-back eigenEnterprise update, if any (plan/phase-upgrades.md §6.4 step 7). */
  update: UpdateNotice | null
  /** Tasks other members assigned to this person (open), and news on the ones they assigned (unseen). */
  tasks: NeedsYouTasks
  /** The person's own reminders with an open occurrence and no running snooze (one item per reminder). */
  reminders: ReminderView[]
  /** AI co-workers' finished or stopped rhythm and assignment runs this person answers for or asked for, until acknowledged (C6). */
  coworkerNotices: CoworkerNotice[]
  /** Decision questions asked of this person: Clef was unsure, the person answers from the closed set (CB2, decisions.questions). */
  decisionQuestions: DecisionQuestionView[]
  /** The company's own modules: a failed one (owner + admins), a deploy waiting for an admin's click, the owner's one-time sharing OK (U2). */
  moduleNotices: ModuleNotice[]
  /** What's happening (wish 75a4e570): the brain's latest activity digest, as this person may see it (dashboard.patterns). */
  patterns: PatternToolView
  /** Team questions asked of this person that they have not answered yet (questions.list for_me; wish f3fc516e). */
  questionsForMe: TeamQuestionView[]
  /** The person's inbox sections (dashboard.inbox, wish 57d4249f), placed by the page's load as the person. */
  inbox: Inbox
  /** The person's section choice (dashboard.sections), placed by the page's load. */
  sections: SectionPrefs
  /** What the page's own parts (greeting line, Projects tile) already have, placed by the page's load (dashboard-ready.ts). */
  ready: DashboardReady
}

/**
 * The dashboard at `/` (polish P-2, formerly /overview): which modules are
 * active, what needs the member, and the work the agent did. Read-only:
 * module results come from kernel read tools as the signed-in member;
 * actions and approvals are store reads.
 */
export async function loadDashboard(userId: string): Promise<Omit<Dashboard, 'inbox' | 'sections' | 'ready'>> {
  const kernel = await appKernel()
  const role = await getUserRole(userId)
  const isAdmin = isAdminRole(role)

  const overview = await buildOverview({
    manifests: kernel.modules.list(),
    activations: await kernel.activations.list(),
    registry: kernel.registry,
    ctx: humanContext(userId, isAdmin),
    canReadResults: isAdmin,
    resultSources: overviewResultSources(),
    // Agent actions = tool executions that changed something; reads (including
    // this page's own) are audited too but are not work to show.
    recentToolEvents: async () => {
      const rows = await getDb()
        .select({ ts: kernelEvents.ts, payload: kernelEvents.payload })
        .from(kernelEvents)
        .where(
          and(
            eq(kernelEvents.type, 'tool.executed'),
            ne(sql`${kernelEvents.payload}->>'auditClass'`, 'read'),
          ),
        )
        .orderBy(desc(kernelEvents.ts))
        .limit(RECENT_ACTIONS)
      return rows.map((row) => ({ ts: row.ts.toISOString(), payload: row.payload }))
    },
    pendingApprovals: async () => {
      const pending = await kernel.approvals.listPending()
      if (pending.length === 0) return []
      const names = await defaultMemberNames([...new Set(pending.map((r) => r.principalId))], userId)
      return pending.map((r) => ({ ...r, by: names.get(r.principalId) }))
    },
  })

  // What the person ticked off in Needs you stays off their dashboard (wish 10323d4d); it decides nothing.
  const done = new Set(await getDoneKeys(userId))
  const open = withoutDone(
    {
      approvals: overview.approvals,
      decisionQuestions: await needsYouDecisionQuestions(userId),
      questionsForMe: (await listQuestions(await teamQuestionDeps(), userId, { forMe: true })).questions,
      moduleNotices: await liveModuleNotices({ userId, isOwner: role === 'owner', isAdmin }),
    },
    done,
  )

  return {
    overview: { ...overview, approvals: open.approvals },
    backup: role === 'owner' ? await ownerBackupNotice() : null,
    update: role === 'owner' ? await ownerUpdateNotice() : null,
    tasks: await needsYouTasks(await assignedTaskDeps(), userId),
    reminders: await needsYouReminders(await reminderDeps(), userId),
    coworkerNotices: await coworkerNoticesFor(userId),
    decisionQuestions: open.decisionQuestions,
    moduleNotices: open.moduleNotices,
    patterns: await dashboardPatterns(userId),
    questionsForMe: open.questionsForMe,
  }
}

/** A failed or rolled-back update is the owner's to look at (plan/phase-upgrades.md §6.4). */
async function ownerUpdateNotice(): Promise<UpdateNotice | null> {
  try {
    return updateNotice(await new EeClient().upgrade())
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) return null // not on an ee box: no updates to watch
    throw err
  }
}

/** A failed or missing nightly backup is the owner's to fix (plan/phase-backups.md). */
async function ownerBackupNotice(): Promise<BackupNotice | null> {
  try {
    return backupNotice(await new EeClient().backups())
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) return null // not on an ee box: no backups to watch
    throw err
  }
}
