// Hand-written official-module bundle (loader specs): relfix 0.2.0, a changed tool and a new one.
import { z } from 'zod'

const VERSION = '0.2.0'
const probe = () => (globalThis.__relfix ??= { events: [], failStart: null })

export default {
  manifest: {
    id: 'relfix',
    name: 'Release fixture',
    version: VERSION,
    tools: ['relfix.hello', 'relfix.shout'],
    permissions: { roles: ['admin'] },
  },
  tools: () => [
    {
      name: 'relfix.hello',
      module: 'relfix',
      summary: 'Says which version answers.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: { roles: ['admin'] },
      handler: async () => ({ version: VERSION }),
    },
    {
      name: 'relfix.shout',
      module: 'relfix',
      summary: 'Says a word louder.',
      auditClass: 'read',
      inputSchema: z.object({ word: z.string() }).strict(),
      permission: { roles: ['admin'] },
      handler: async (_ctx, input) => ({ word: input.word.toUpperCase() }),
    },
  ],
  routes: [],
  // §11: a port; start(ctx) sees the same ctx (it records whether ctx.ports is there).
  ports: () => ({ 'relfix.version': { version: () => VERSION } }),
  // A spec can hold start open (probe().startGate[VERSION], a promise) to make a swap slow.
  start: async (ctx) => {
    probe().events.push(`start ${VERSION}`)
    probe().startCtx = typeof ctx?.ports?.get
    const gate = probe().startGate?.[VERSION]
    if (gate) {
      await gate
      probe().events.push(`started ${VERSION}`)
    }
    if (probe().failStart === VERSION) throw new Error(`start of ${VERSION} failed on purpose`)
  },
  stop: () => {
    probe().events.push(`stop ${VERSION}`)
  },
  // Event subscriptions (subscriptions.ts): a spec sets probe().subscribe to the types it wants.
  get events() {
    const types = probe().subscribe
    if (!types) return undefined
    return Object.fromEntries(
      types.map((t) => [t, async (event) => void probe().events.push(`event ${t} ${event.id}`)]),
    )
  },
}
