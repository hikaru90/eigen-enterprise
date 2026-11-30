import type { CoworkerTurnsHandle } from './server/live-turns'
// AI co-workers and the org chart as an official module (plan/phase-module-releases.md §10, §11;
// plan/phase-ai-coworkers.md): built by scripts/module-build into modules-dist/coworkers/<version>/ and
// loaded by the core's module host at boot. Its pages (/coworkers and Settings → Co-workers) are routes/;
// its services are server/. Its tables stay in the core's schema (src/lib/server/db/coworkers.schema.ts,
// coworker-events.schema.ts). The org chart pages (Settings → Org chart, a seat's profile) and the
// co-worker profile endpoint stay in the core and read it through its registry tools.
// Ports it gives the core: `coworkers.directory` (Memory's writer check), `coworkers.tasks` (a task given
// to a co-worker queues its turn), `coworkers.presence` (Messages) and `coworkers.notices` (Needs you on
// the dashboard and in the bell). It reads Messages through `messages.chat` / `messages.live` and runs its
// turns in the core's agent runtime ($lib/server/agent/runtime-host, which boot provides).
// start() starts the turns (the messages listener, resume and sweep) and provides the rhythms' tick;
// stop() takes both back.
import type { KernelRegistry } from '$lib/kernel/registry'
import { provideModuleTick } from '$lib/server/job-queue/module-ticks'
import { COWORKERS_MODULE_ID, coworkersManifest } from './manifest'
import { coworkersDirectory, coworkersNotices, coworkersPresence, coworkersTasks } from './server/ports'
import { createCoworkersTools } from './tools'

type StartContext = { registry: Pick<KernelRegistry, 'execute'> }

/** globalThis: this process's co-worker turns (task-work.ts reads them; only one set may listen across re-loads). */
const host = globalThis as { __eeCoworkerTurns?: CoworkerTurnsHandle }

let stopped = false
let unprovideTick: (() => void) | null = null
let unshutdown: (() => void) | null = null

async function startTurns(ctx: StartContext): Promise<void> {
  // The agent runtime stays core: boot provides it once the orchestrator is composed (maybe after this load).
  const runtime = await (await import('$lib/server/agent/runtime-host')).agentRuntime()
  if (stopped) return
  const [{ startCoworkerTurns }, { onShutdownSignal }] = await Promise.all([import('./server/live-turns'), import('$lib/server/shutdown')])
  host.__eeCoworkerTurns?.stop()
  const handle = await startCoworkerTurns({ registry: ctx.registry, runtime })
  if (stopped) {
    handle.stop()
    return
  }
  host.__eeCoworkerTurns = handle
  unshutdown = onShutdownSignal('AI co-worker turns', handle.stop)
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

export default {
  manifest: coworkersManifest,
  tools: () => createCoworkersTools(),
  ports: (): Record<string, unknown> => ({
    'coworkers.directory': coworkersDirectory(),
    'coworkers.tasks': coworkersTasks(),
    'coworkers.presence': coworkersPresence(),
    'coworkers.notices': coworkersNotices(),
  }),
  start: (ctx: unknown) => {
    stopped = false
    unprovideTick = provideModuleTick(COWORKERS_MODULE_ID, tickRhythms)
    // The turns start in the background (they wait for Messages and the agent runtime); a failure is
    // logged loud and the rest of the app keeps running, as when boot started them.
    void startTurns(ctx as StartContext).catch((err: unknown) => {
      console.error('[coworkers] could not start the AI co-workers:', err)
    })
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
}
