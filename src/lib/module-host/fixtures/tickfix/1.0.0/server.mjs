// Hand-written official-module bundle (loader specs): tickfix 1.0.0. Like a built bundle
// (scripts/module-build/build.mjs), it takes the core functions it calls from the host surface
// when it is evaluated, and its start() provides a background tick that its stop() takes back.
const surface = globalThis[Symbol.for('eigen.host-surface/1')]
if (!surface) throw new Error('official module: the host surface is not set')
const { provideModuleTick } = surface['$lib/server/job-queue/module-ticks']

let undo = null

export default {
  manifest: {
    id: 'tickfix',
    name: 'Tick fixture',
    version: '1.0.0',
    tools: [],
    permissions: { roles: ['admin'] },
  },
  tools: () => [],
  routes: [],
  start: () => {
    undo = provideModuleTick('tickfix', async () => {})
  },
  stop: () => {
    undo?.()
    undo = null
  },
}
