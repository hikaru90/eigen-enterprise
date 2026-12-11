// AI co-workers and the org chart as an official module (plan/phase-module-releases.md §10, §11;
// plan/phase-ai-coworkers.md; on the SDK: plan/phase-module-repos.md): built by scripts/module-build
// into modules-dist/coworkers/<version>/ and loaded by the core's module host at boot. Its pages
// (/coworkers) are routes/, its components ui/, its strings messages.ts (m.ts); its services are server/;
// context.ts holds the context tools(ctx) binds. The org chart pages (Settings → Org chart, a seat's
// profile) and the co-worker profile endpoint stay in the core and read it through its registry tools;
// the org chart itself is core UI (the kit's OrgDiagram). Embeds (embeds/): `coworkers.seat-runs` (its
// run log and "Would pick up" on a seat's profile) and `coworkers.profile-panel` (the nucleus layout places it, `?coworker=`). Its own tables (rhythms, runs,
// notices, event subscriptions/routes/observations) live in mod_coworkers (schema.ts; adopted from the
// company schema by the host); a co-worker's user row, its profile and the org chart stay core and are
// written through `agentRuntimeOf(ctx).identity`.
// Ports it gives the core: `coworkers.directory` (Memory's writer check), `coworkers.tasks` (a task given
// to a co-worker queues its turn), `coworkers.presence` (Messages) and `coworkers.notices` (Needs you on
// the dashboard and in the bell). It reads Messages through `messages.chat` / `messages.live` and runs its
// turns in the core's agent runtime (`agentRuntimeOf(ctx)`, which waits for boot to provide it).
// start() starts the turns (the messages listener, resume and sweep) and provides the rhythms' tick;
// stop() takes both back.
import { agentRuntimeOf, backgroundOf, defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import type { CoworkerTurnsHandle } from './server/live-turns'
import { bindCoworkersContext } from './context'
import { coworkersManifest } from './manifest'
import { coworkersDirectory, coworkersNotices, coworkersPresence, coworkersTasks } from './server/ports'
import { createCoworkersTools } from './tools'

/** globalThis: this process's co-worker turns (task-work.ts reads them; only one set may listen across re-loads). */
const host = globalThis as { __eeCoworkerTurns?: CoworkerTurnsHandle }

let stopped = false
let unprovideTick: (() => void) | null = null
let unshutdown: (() => void) | null = null

async function startTurns(ctx: OfficialModuleContext): Promise<void> {
  const agent = agentRuntimeOf(ctx)
  // The agent runtime stays core: boot provides it once the orchestrator is composed (maybe after this load).
  const runtime = await agent.runtime()
  if (stopped) return
  const { startCoworkerTurns } = await import('./server/live-turns')
  host.__eeCoworkerTurns?.stop()
  const handle = await startCoworkerTurns({ registry: ctx.registry, runtime, agent })
  if (stopped) {
    handle.stop()
    return
  }
  host.__eeCoworkerTurns = handle
  unshutdown = agent.onShutdown('AI co-worker turns', handle.stop)
}

/** The rhythms' due slots, on every job-queue tick (C6): a failure is logged loud and never stops the rest of the tick. */
async function tickRhythms(): Promise<void> {
  try {
    const [{ liveRhythmDeps }, { tickRhythms: tick }] = await Promise.all([import('./server/rhythm-live'), import('./server/rhythms')])
    const queued = await tick(await liveRhythmDeps())
    if (queued.length > 0) console.info('[coworkers] rhythm slots queued', { runs: queued.map((r) => r.id) })
  } catch (err) {
    console.error('[coworkers] rhythm tick failed', { message: err instanceof Error ? err.message : String(err) })
  }
}

export default defineOfficialModule({
  manifest: coworkersManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindCoworkersContext(ctx)
    return createCoworkersTools()
  },
  ports: (): Record<string, unknown> => ({
    'coworkers.directory': coworkersDirectory(),
    'coworkers.tasks': coworkersTasks(),
    'coworkers.presence': coworkersPresence(),
    'coworkers.notices': coworkersNotices(),
  }),
  start: (ctx: OfficialModuleContext) => {
    stopped = false
    unprovideTick = backgroundOf(ctx).provideTick(tickRhythms)
    // The turns start in the background (they wait for Messages and the agent runtime); a failure is
    // logged loud and the rest of the app keeps running, as when boot started them.
    void startTurns(ctx).catch((err: unknown) => {
      console.error('[coworkers] could not start the AI co-workers:', err)
    })
  },
  lifecycle: {
    // A member left: their "Needs you" notices go and runs they asked for forget the requester (what
    // the cascade from "user" did; the contract release drops those FKs). A failure throws and blocks
    // the removal (SDK).
    memberRemoved: async (_ctx: OfficialModuleContext, { memberId }) => {
      const [{ coworkersDb }, { forgetMember }] = await Promise.all([import('./server/db'), import('./server/member-removed')])
      await forgetMember(coworkersDb(), memberId)
    },
  },
  stop: () => {
    stopped = true
    unprovideTick?.()
    unprovideTick = null
    unshutdown?.()
    unshutdown = null
    host.__eeCoworkerTurns?.stop()
    host.__eeCoworkerTurns = undefined
  },
})
