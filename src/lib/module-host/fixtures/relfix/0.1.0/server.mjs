// Hand-written official-module bundle (loader specs): relfix 0.1.0, one tool.
import { z } from 'zod'

const VERSION = '0.1.0'
const probe = () => (globalThis.__relfix ??= { events: [], failStart: null })

export default {
  manifest: {
    id: 'relfix',
    name: 'Release fixture',
    version: VERSION,
    tools: ['relfix.hello'],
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
}
