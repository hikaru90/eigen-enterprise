import { raceWithTimeout } from '$lib/server/async/race-with-timeout'
import { tickBrainDedupe } from '$lib/server/brain/graph/dedupe-tick'
import { tickBrainIntake } from '$lib/server/brain/intake/tick'
import { startBrainPass } from '$lib/server/brain/lane'
import { tickBrainWiki } from '$lib/server/brain/wiki/tick'
import { pluginOn } from '$lib/server/plugins/background'
import { tickCalendarReminders } from './calendar-reminders-tick'
import { tickConnectHub } from './connect-hub-tick'
import { tickContributeShare } from './contribute-share-tick'
import { tickManagedDomains } from './domains-tick'
import { drainUserJobQueue } from './drain'
import { tickEmailPlatform } from './email-tick'
import { ensureOvernightJobsEnqueued } from './ensure-overnight'
import { moduleTick } from './module-ticks'
import { tickPatterns } from './patterns-tick'
import { recoverStaleRunningJobs } from './recover-stale-running'
import { loadJobQueueSnapshot } from './snapshot'
import { tickTraces } from './traces-tick'

export type TickGlobalJobQueueResult = {
  enqueued: number
  drain: Awaited<ReturnType<typeof drainUserJobQueue>>
}

/** Abort a stuck tick so the in-process guard cannot block the loop for hours. */
export const JOB_QUEUE_TICK_TIMEOUT_MS = 5 * 60 * 1000

let ticking = false
let tickCount = 0

/** Log queue depth every N ticks even when idle (default 15 min at 60s interval). */
const HEARTBEAT_EVERY_TICKS = 15

async function runTickBody(): Promise<TickGlobalJobQueueResult> {
  tickCount += 1
  const recoveredStale = await recoverStaleRunningJobs()
  if (recoveredStale > 0) {
    console.info('[job-queue] recovered stale running jobs', { recoveredStale })
  }
  // Plugin work runs only while its plugin is switched on (owner, 2026-11-12).
  // The drain stays: it runs what is already queued (agent webhooks, onboarding).
  const enqueued = (await pluginOn('memory', 'overnight consolidation')) ? await ensureOvernightJobsEnqueued() : 0
  const drain = await drainUserJobQueue()
  if (await pluginOn('email', 'email background work (DNS checks, scheduled sends, flows)')) {
    await tickEmailPlatform()
    // Bought domains become mail domains (plan/managed-domains.md DM5).
    await tickManagedDomains()
  }
  // GitHub repos syncs on its own 60 s tick (an official module: modules/repos start()/stop()).
  // Reminders before people's events (plan/calendar.md K3), while Calendar is on.
  if (await pluginOn('calendar', 'calendar reminders and sync')) {
    await tickCalendarReminders()
    // Google / Microsoft sync (K5/K6): the module tick only starts a bounded pass in the background.
    await moduleTick('calendar')?.()
  }
  // Drive is a system module: its unreferenced-blob sweep runs hourly, plugin or not. Drive is an
  // official module, so it provides the sweep as its module tick from start() (modules/drive/blobs-tick.ts).
  await moduleTick('drive')?.()
  // Contribute is a system module (always on); sharing has its own owner switch in Settings → Company.
  await tickContributeShare()
  // Product signals (plan/traces-phone-home.md): on by default; the owner's switch in Settings → Company.
  await tickTraces()
  // The makers' sign-in relay (plan/phase-connect-relay.md R1): expired sign-ins and handoffs go.
  await tickConnectHub()
  // AI co-workers are core: their rhythms' due slots run on every tick (plan/phase-ai-coworkers.md C6). An
  // official module, so it provides the rhythms' pass as its module tick from start() (it logs its own failures).
  await moduleTick('coworkers')?.()
  // What's happening on the dashboard: the brain's daily digest of observable activity (wish 75a4e570).
  await tickPatterns()
  // Messages reconciles its messages into the company brain's intake (modules/messages/brain-report.ts),
  // provided as its module tick from start(); it throttles itself to once a minute and logs its own failures.
  await moduleTick('messages')?.()
  // The company brain (plan/phase-brain-wiki.md): the intake (W1: project reconcile, brain.meta_level
  // in shadow, the graph compiler) then the wiki (W3: people pages, the ingest compiler under its
  // spend cap). On its own lane (../brain/lane.ts): a pass takes minutes of model calls and must
  // never hold this tick; while one runs, this tick starts none.
  startBrainPass(async () => {
    await tickBrainIntake()
    await tickBrainWiki()
    // Round 6 X8: the background dedupe of people and organisations (its own 10-minute throttle).
    await tickBrainDedupe()
  })
  const hasActivity = enqueued > 0 || drain.claimed > 0 || recoveredStale > 0
  const shouldHeartbeat = tickCount % HEARTBEAT_EVERY_TICKS === 0
  const shouldInspectBacklog = hasActivity || shouldHeartbeat || drain.claimed === 0

  if (shouldInspectBacklog) {
    const snapshot = await loadJobQueueSnapshot()
    if (hasActivity) {
      console.info('[job-queue] tick', { enqueued, ...drain, queue: snapshot })
    } else if (shouldHeartbeat) {
      console.info('[job-queue] heartbeat', { tickCount, queue: snapshot })
    }

    if (snapshot.pendingDue > 0 && drain.claimed === 0) {
      console.warn('[job-queue] due jobs waiting but none claimed', {
        pendingDue: snapshot.pendingDue,
        oldestDuePendingAgeSec: snapshot.oldestDuePendingAgeSec,
        running: snapshot.running,
      })
    }
  }

  return { enqueued, drain }
}

/** Global queue tick: enqueue due overnight jobs, then drain pending work for all users. */
export async function tickGlobalJobQueue(
  timeoutMs: number = JOB_QUEUE_TICK_TIMEOUT_MS,
): Promise<TickGlobalJobQueueResult> {
  if (ticking) {
    console.warn('[job-queue] tick skipped — previous tick still running')
    return { enqueued: 0, drain: { claimed: 0, completed: 0, failed: 0 } }
  }

  ticking = true
  try {
    return await raceWithTimeout('job-queue tick', runTickBody, timeoutMs)
  } finally {
    ticking = false
  }
}
