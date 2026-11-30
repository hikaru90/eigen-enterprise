// The recap as an official module (plan/phase-module-releases.md §10, §11): built by scripts/module-build
// into modules-dist/recap/<version>/ and loaded by the core's module host at boot. No pages of its own
// (its /m/recap page is the core's generic module overview). It reaches the owners through the chat
// gateway's port `chat-gateway.owner-messenger`, looked up on every run. start() arms the scheduler
// tick (5 minutes; the scheduler itself runs at most once per UTC day, only while recap is on); stop()
// clears it.
import type { OfficialModuleContext } from '$lib/module-host/context'
import type { ChatGatewayOwnerMessenger } from '$lib/ports/chat-gateway'
import { createRecapModule, type RecapBoot } from './index'
import { recapManifest } from './manifest'
import { RECAP_MODULE_ID, type RecapDeps } from './types'

export const OWNER_MESSENGER_PORT = 'chat-gateway.owner-messenger'
export const RECAP_TICK_MS = 5 * 60_000

/** The deps of one run, resolved now: the pooled db handle (lazy) and the chat gateway's port. */
function liveDeps(ctx: OfficialModuleContext): () => Promise<RecapDeps> {
  const messenger = () => ctx.ports.get<ChatGatewayOwnerMessenger>(OWNER_MESSENGER_PORT)
  return async () => ({
    db: (await import('./live')).recapDb(),
    telegram: { sendMessage: async (chatId, text) => (await messenger()).sendText(chatId, text) },
    allowlist: { list: async () => (await messenger()).allowlist() },
    eventSink: ctx.eventSink,
  })
}

function recapFor(ctx: OfficialModuleContext): RecapBoot {
  return createRecapModule(liveDeps(ctx), { isActive: () => ctx.activations.get(RECAP_MODULE_ID) })
}

let tick: ReturnType<typeof setInterval> | null = null

function stop(): void {
  if (tick) clearInterval(tick)
  tick = null
}

export default {
  manifest: recapManifest,
  tools: (ctx: OfficialModuleContext) => [recapFor(ctx).runNowTool],
  start: (ctx: OfficialModuleContext) => {
    stop()
    const recap = recapFor(ctx)
    tick = setInterval(() => {
      void recap.scheduler.maybeRun(new Date()).catch((err: unknown) => {
        // The scheduler retries the same day; never let a tick kill the process.
        console.error('[recap] scheduler tick failed', err)
      })
    }, RECAP_TICK_MS)
  },
  stop,
}
