// Messages as an official module (plan/phase-module-releases.md §10, §11): built by scripts/module-build
// into modules-dist/messages/<version>/ and loaded by the core's module host at boot. Its page (/messages,
// the full-bleed chat) and endpoints (/api/messages, the SSE streams among them) are routes/; its views
// are ui/. Its tables stay in the core's schema (src/lib/server/db/messages.schema.ts).
// Ports it gives the core (types in $lib/ports/messages): `messages.chat` (the co-workers', the sidebar
// counter's and the bell's reads), `messages.live` (the stream hub and the typing board) and, for Calls,
// `messages.call-contexts` and `messages.call-log`.
// start() provides the brain reconcile (brain-report.ts, messages → the company brain) as its module
// tick and as its brain backfill; stop() takes both back.
import { provideBrainBackfill } from '$lib/server/brain/intake/backfill'
import { provideModuleTick } from '$lib/server/job-queue/module-ticks'
import { tickMessagesBrain } from './brain-report'
import { messagesManifest } from './manifest'
import { callContextsFromMessages, callLogToMessages, messagesChat, messagesLive } from './ports'
import { createMessagesTools } from './tools'

const liveDeps = async () => (await import('./live')).messagesDeps()

function ports(): Record<string, unknown> {
  return {
    'messages.chat': messagesChat(liveDeps),
    'messages.live': messagesLive(),
    'messages.call-contexts': callContextsFromMessages(liveDeps),
    'messages.call-log': callLogToMessages(liveDeps),
  }
}

let undo: Array<() => void> = []

export default {
  manifest: messagesManifest,
  start: () => {
    for (const u of undo) u()
    undo = [
      provideModuleTick(messagesManifest.id, () => tickMessagesBrain()),
      provideBrainBackfill(messagesManifest.id, async () => {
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
  tools: () => createMessagesTools(),
  ports,
}
