import { buildModule } from './src/module.ts'
import { pgStore } from './src/store-pg.ts'
import { connectModuleDb } from './vendor/eigen-sdk/module-db.ts'
import { defineModule, moduleContext, type ModuleSession } from './vendor/eigen-sdk/module-runtime.ts'

const db = await connectModuleDb()
let running: { session(): ModuleSession | null } | null = null
const session = (): ModuleSession => {
  const s = running?.session()
  if (!s) throw new Error('the module is not connected to its kernel right now')
  return s
}

const { tools, runner } = buildModule({
  store: pgStore(db),
  fetch: (url, init) => fetch(url, init),
  env: process.env,
  data: () => moduleContext(session, null, null).data,
})

running = defineModule({ tools }).run()
runner.start()
