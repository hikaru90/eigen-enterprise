// Messages as an official module (plan/phase-module-releases.md §10, §11; on the SDK:
// plan/phase-module-repos.md): built by scripts/module-build into modules-dist/messages/<version>/ and
// loaded by the core's module host at boot. Its page (/messages, the full-bleed chat) and endpoints
// (/api/messages, the SSE streams among them) are routes/; they reach the module's context through
// context.ts, which tools(ctx) binds when the host loads the module. Its views are ui/. Its tables live
// in its own schema mod_messages (schema.ts; adopted from the company schema by the host).
// Ports it gives the core (types in published/ports.ts): `messages.chat` (the co-workers', the sidebar
// counter's and the bell's reads), `messages.live` (the stream hub and the typing board) and, for Calls,
// `messages.call-contexts` and `messages.call-log`.
// start() provides the brain reconcile (brain-report.ts, messages → the company brain) as its module
// tick and as its brain backfill; stop() takes both back. No member lifecycle hook: none of its tables
// references "user" (member ids are plain text), so nothing cascaded on a removal and nothing changes.
import { backgroundOf, brainIntakeOf, defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { tickMessagesBrain } from './brain-report'
import { bindMessagesContext } from './context'
import { messagesManifest } from './manifest'
import { callContextsFromMessages, callLogToMessages, messagesChat, messagesLive } from './ports'
import { createMessagesTools } from './tools'

const live = () => import('./live')
const liveDeps = async () => (await live()).messagesDeps()

let undo: Array<() => void> = []

export default defineOfficialModule({
  manifest: messagesManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindMessagesContext(ctx)
    return createMessagesTools()
  },
  ports: (ctx: OfficialModuleContext): Record<string, unknown> => {
    bindMessagesContext(ctx)
    return {
      'messages.chat': messagesChat(liveDeps),
      'messages.live': messagesLive(),
      'messages.call-contexts': callContextsFromMessages(liveDeps),
      'messages.call-log': callLogToMessages(liveDeps),
    }
  },
  start: (ctx: OfficialModuleContext) => {
    bindMessagesContext(ctx)
    for (const u of undo) u()
    undo = [
      backgroundOf(ctx).provideTick(() => tickMessagesBrain()),
      brainIntakeOf(ctx).provideBackfill(async () => {
        const { reconcileMessagesBrain, liveMessagesBrainDeps } = await import('./brain-report')
        const r = await reconcileMessagesBrain(await liveMessagesBrainDeps())
        return { message: r.upserts + r.deletes }
      }),
    ]
  },
  stop: () => {
    for (const u of undo) u()
    undo = []
  },
})
