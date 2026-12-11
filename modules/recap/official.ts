// The daily recap as an official module (plan/phase-module-releases.md §10, §11; wish b91e73fa): built
// by scripts/module-build into modules-dist/recap/<version>/ and loaded by the core's module host at
// boot. It needs no other module: each member's recap goes on their bell (the port `recap.inbox`, read
// by the notification inbox) and to their devices as a push. No pages of its own (its /m/recap page is
// the core's generic module overview; the switch is in Settings → Account). start() arms the tick
// (every 5 minutes, outside any request, so on the background pool): while recap is on, every member
// whose local morning it is gets today's recap, once. stop() clears it.
import { defineOfficialModule, type OfficialModuleContext } from '../../contracts/sdk/official'
import { recapInbox } from './inbox'
import { recapManifest } from './manifest'
import type { RecapInbox } from './published/ports'
import { runDueRecaps } from './run'
import { createRecapTools } from './tools'
import { RECAP_MODULE_ID } from './types'

export const RECAP_TICK_MS = 5 * 60_000

const deps = (ctx: OfficialModuleContext) => async () => (await import('./live')).liveRecapDeps(ctx)

let tick: ReturnType<typeof setInterval> | null = null

function stop(): void {
  if (tick) clearInterval(tick)
  tick = null
}

/** One tick: nothing while recap is switched off; otherwise every member whose morning it is. */
export async function recapTick(ctx: OfficialModuleContext): Promise<void> {
  if (!(await ctx.activations.get(RECAP_MODULE_ID))) return
  await runDueRecaps(await deps(ctx)())
}

export default defineOfficialModule({
  manifest: recapManifest,
  tools: (ctx: OfficialModuleContext) => createRecapTools(deps(ctx)),
  ports: (ctx: OfficialModuleContext): Record<string, unknown> => {
    const inbox: RecapInbox = { itemsFor: async (userId) => recapInbox(await deps(ctx)()).itemsFor(userId) }
    return { 'recap.inbox': inbox }
  },
  start: (ctx: OfficialModuleContext) => {
    stop()
    tick = setInterval(() => {
      void recapTick(ctx).catch((err: unknown) => {
        // A member's failure is handled inside; this is the tick itself (the db, the member list).
        console.error('[recap] tick failed (tried again next tick)', err)
      })
    }, RECAP_TICK_MS)
  },
  stop,
  lifecycle: {
    // A member left: their switch and every recap of theirs go (once the cascade from "user" was
    // this; the contract release drops that FK). A failure throws and blocks the removal (SDK).
    memberRemoved: async (ctx: OfficialModuleContext, { memberId }) => {
      await (await deps(ctx)()).store.forgetMember(memberId)
    },
  },
})
