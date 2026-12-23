import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type postgres from 'postgres'
/**
 * The previous release's side of the upgrade rehearsal (scripts/upgrade-rehearsal.mjs).
 *
 * This file is COPIED into the previous release's checkout and runs there,
 * with that release's own code (its kernel, modules, DB layer and vite config):
 * it is how "the previous app version, still running during blue/green" reads
 * the database. It only uses kernel entry points that every release it can run
 * against has: bootstrapKernel, registerAdminTools, ensureSystemModulesActive,
 * registry.execute, the Better Auth adapter, and (since v0.5.51, when the
 * official modules left the core build) registerOfficialModulesFromSource.
 *
 * Official modules (demo, drive, contacts, …) are bundles the app loads under ee
 * ($EE_STATE_DIR). The rehearsal runs outside ee, so it registers them from the
 * release's own source. A release WITH module databases (it has
 * src/lib/server/module-db-live.ts) gives every module its own schema + role the
 * way its loader does under ee (provision, which adopts legacy tables, then the
 * module's migrations as its role) and a context whose db() is that connection:
 * its own registerOfficialModulesFromSource has no module database (its db()
 * throws), so a module whose tables moved (contacts) could not be seeded or read.
 * A release from before module databases uses registerOfficialModulesFromSource. A module the
 * release pins in modules.lock.json (it left for its own repo) is registered the same way from its
 * verified bundle, which the rehearsal fetched into the release checkout.
 *
 *   seed <owner-email>   claim the empty company (first account = owner, as on a
 *                        dev/test instance) and seed the demo company through
 *                        demo.seed_company, as scripts/demo-company.ts does
 *   smoke <out.json>     boot the registry like the app does and call every read
 *                        tool in scripts/upgrade-rehearsal-smoke.mjs as the owner;
 *                        one result per tool goes to <out.json>
 */
import { registerAdminTools } from '$lib/kernel/admin-bootstrap'
import type { OfficialToolContext } from '$lib/module-host/context'
import { registerOfficialModulesFromSource } from '$lib/module-host/source'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext } from '$lib/kernel/types'
import { auth } from '$lib/server/auth'
import { personFor } from '$lib/server/auth/user-role'
import { bootApp } from '$lib/server/boot'
import { withDbUser } from '$lib/server/db'
import { dbMemberStore } from '$lib/server/members/db-store'
import { bootstrapKernel, ensureSystemModulesActive } from '../modules/index'
import { SMOKE, summarize, type SmokeOutputs } from './upgrade-rehearsal-smoke.mjs'

/** The signed-out DB session (hooks.server.ts): an account is made before its person exists. */
const SIGNED_OUT = ''

type Kernel = OfficialToolContext

/** A file of the release checkout (the cwd), imported with the release's own module graph. */
async function releaseFile<T>(rel: string): Promise<T> {
  const path = resolve(rel)
  if (!existsSync(path)) throw new Error(`this release has no ${rel}`)
  return (await import(/* @vite-ignore */ pathToFileURL(path).href)) as T
}

/** The tags of a module's own migrations, as its build lists them (migrations/meta/_journal.json). */
function sourceMigrationTags(moduleDir: string): string[] {
  const journal = join(moduleDir, 'migrations', 'meta', '_journal.json')
  if (!existsSync(join(moduleDir, 'migrations'))) return []
  const entries = (JSON.parse(readFileSync(journal, 'utf8')) as { entries: { tag: string }[] }).entries
  return entries.map((e) => e.tag)
}

/**
 * The release's official modules from source, each with its real module database when the release
 * has module databases; returns the ids registered now (one already in `kernel` is left as it is).
 */
async function registerOfficialModules(kernel: Kernel): Promise<string[]> {
  if (!existsSync(resolve('src/lib/server/module-db-live.ts')))
    return registerOfficialModulesFromSource(kernel)
  const [live, migrations, context, glue, ports, wiring] = await Promise.all([
    releaseFile<typeof import('$lib/server/module-db-live')>('src/lib/server/module-db-live.ts'),
    releaseFile<typeof import('$lib/module-host/migrations')>('src/lib/module-host/migrations.ts'),
    releaseFile<typeof import('$lib/module-host/context')>('src/lib/module-host/context.ts'),
    releaseFile<typeof import('$lib/module-host/kernel-glue')>('src/lib/module-host/kernel-glue.ts'),
    releaseFile<typeof import('$lib/module-host/ports')>('src/lib/module-host/ports.ts'),
    releaseFile<typeof import('$lib/kernel/wiring')>('src/lib/kernel/wiring.ts'),
  ])
  // The SDK part of a module's context, in the releases whose loader adds it (official-sdk.ts).
  const sdk = existsSync(resolve('src/lib/module-host/official-sdk.ts'))
    ? await releaseFile<typeof import('$lib/module-host/official-sdk')>('src/lib/module-host/official-sdk.ts')
    : null
  const databases = await live.liveModuleDatabases()
  const base = context.officialModuleContext(kernel)
  const ids: string[] = []
  /** What the loader does for a bundle: its schema and role, its migrations as that role, then its definition. */
  async function register(id: string, dir: string, migrationTags: string[], definitionUrl: string): Promise<void> {
    const info = await databases.provision(id)
    await migrations.applyModuleMigrations({
      sql: databases.sql(info),
      moduleId: id,
      schema: info.name,
      migrations: await migrations.readModuleMigrations(dir, migrationTags),
      dir: join(dir, 'migrations'),
    })
    const db = (): postgres.Sql => databases.sql(info)
    const ctx = { ...base, db, ...(sdk ? sdk.officialSdkServices(id, kernel, db) : {}) }
    const definition = (
      (await import(/* @vite-ignore */ definitionUrl)) as {
        default: {
          manifest: Parameters<Kernel['modules']['registerOfficialModule']>[0]
          tools: (ctx: unknown) => unknown[] | Promise<unknown[]>
          ports?: (ctx: unknown) => Record<string, unknown> | Promise<Record<string, unknown>>
        }
      }
    ).default
    if (definition.manifest.id !== id) throw new Error(`${definitionUrl}: its manifest says id ${definition.manifest.id}`)
    kernel.modules.registerOfficialModule(definition.manifest)
    const tools = (await definition.tools(ctx)) as Parameters<typeof wiring.registerModuleTools>[2]
    wiring.registerModuleTools(kernel.registry, kernel.modules, tools, { removable: true })
    for (const [name, impl] of Object.entries((await definition.ports?.(ctx)) ?? {}))
      ports.providePort(name, impl, id)
    await glue.seedSystemModule(kernel, definition.manifest)
    ids.push(id)
  }

  const modulesDir = resolve('modules')
  for (const id of readdirSync(modulesDir).sort()) {
    const dir = join(modulesDir, id)
    if (!existsSync(join(dir, 'release.json')) || kernel.modules.get(id)) continue
    await register(id, dir, sourceMigrationTags(dir), pathToFileURL(join(dir, 'official.ts')).href)
  }

  // A release with modules.lock.json (from v0.5.82) takes the modules that left for their own repos
  // from their verified bundles, fetched into the release checkout by the rehearsal
  // (scripts/upgrade-rehearsal.mjs: node scripts/modules-lock.mjs fetch --out .modules-locked).
  if (existsSync(resolve('modules.lock.json'))) {
    const lockFile = await releaseFile<{
      readModulesLock: () => Array<{ id: string; version: string }>
      lockedBundleDir: (entry: { id: string; version: string }) => string
    }>('scripts/modules-lock-file.mjs')
    const kit = existsSync(resolve('src/lib/module-host/ui-kit.ts'))
      ? await releaseFile<typeof import('$lib/module-host/ui-kit')>('src/lib/module-host/ui-kit.ts')
      : null
    for (const entry of lockFile.readModulesLock()) {
      if (kernel.modules.get(entry.id)) continue
      const dir = lockFile.lockedBundleDir(entry)
      const moduleJson = JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8')) as { migrations?: string[]; usesHostSurface?: boolean; uiKit?: unknown }
      if (moduleJson.usesHostSurface !== false || moduleJson.uiKit) {
        // A bundle built against the host surface reads it while it evaluates, as the loader sets it.
        const surface = await releaseFile<{ HOST_SURFACE: unknown }>('src/lib/module-host/surface.generated.ts')
        ;(globalThis as Record<symbol, unknown>)[Symbol.for('eigen.host-surface/1')] = surface.HOST_SURFACE
      }
      // From v0.6.17 it also reads the core's UI kit then (built into the checkout by the rehearsal).
      if (kit && moduleJson.uiKit) (globalThis as Record<symbol, unknown>)[Symbol.for('eigen.ui-kit/1')] ??= await kit.importServerUiKit('rehearsal')
      await register(entry.id, dir, moduleJson.migrations ?? [], pathToFileURL(join(dir, 'server.mjs')).href)
    }
  }
  return ids
}

async function bootedKernel() {
  const kernel = bootstrapKernel()
  // What the app does at boot (src/lib/server/boot.ts): the admin tools, the system modules on.
  await registerAdminTools(kernel)
  // The official modules (demo among them) from source: the app loads their bundles under ee.
  await registerOfficialModules(kernel)
  await ensureSystemModulesActive(kernel)
  return kernel
}

async function ownerContext(): Promise<ToolContext> {
  const owners = (await dbMemberStore.listMembers()).filter((m) => m.role === 'owner')
  if (owners.length !== 1) throw new Error(`expected exactly one owner, found ${owners.length}`)
  const person = await personFor(owners[0]!.id)
  if (!person) throw new Error(`the owner ${owners[0]!.id} is not a member`)
  return {
    principal: { id: person.id, kind: 'human', roles: person.roles },
    requestId: crypto.randomUUID(),
  }
}

async function seed(email: string): Promise<void> {
  // Claim: on an instance not under ee the first account is the owner (owner-policy.ts),
  // made through Better Auth's own user-create hooks, like the email-code sign-in.
  const ctx = await auth.$context
  await withDbUser(SIGNED_OUT, () =>
    ctx.internalAdapter.createUser(
      { email, name: 'Rehearsal Owner', emailVerified: true },
      { method: 'email-otp' },
    ),
  )
  const kernel = await bootedKernel()
  const owner = await ownerContext()
  await kernel.registry.execute('kernel.module_activate', { module_id: 'demo' }, owner)
  let result: unknown
  try {
    result = await kernel.registry.execute('demo.seed_company', {}, owner)
  } catch (err) {
    const approvalId =
      err instanceof KernelError && err.code === 'approval_required'
        ? err.details?.approvalId
        : undefined
    if (typeof approvalId !== 'string') throw err
    await kernel.registry.execute(
      'kernel.approvals_decide',
      { approval_id: approvalId, decision: 'approved' },
      owner,
    )
    result = await kernel.registry.execute('demo.seed_company', {}, owner)
  }
  console.info(`[rehearsal] seeded: ${JSON.stringify(result)}`)
}

function errorText(err: unknown): string {
  if (err instanceof KernelError) return `${err.code}: ${err.message}`
  if (err instanceof Error) {
    // A Drizzle query error wraps the Postgres one (the missing column or relation) as its cause;
    // the cause leads, the query is cut to its start.
    if (err.cause instanceof Error) {
      const query = err.message.split('\n')[0]!
      return `${err.cause.message} (${query.length > 140 ? `${query.slice(0, 140)}…` : query})`
    }
    return err.message
  }
  return String(err)
}

async function smoke(outPath: string): Promise<void> {
  // The app's own composition root (what the running server boots): its kernel, wired stores and all.
  // Its loader stays off: it would register the bundles in modules-dist/ at the same time as the line below.
  const { kernel } = await bootApp({ officialModules: { start: false } })
  // The official modules with their real databases, so their reads are smoked like the served app's.
  await registerOfficialModules(kernel)
  const owner = await ownerContext()
  const outputs: SmokeOutputs = {}
  const results: { tool: string; ok: boolean; summary?: string; error?: string }[] = []
  for (const item of SMOKE) {
    const name = item.as ?? item.tool
    const ctx = { ...owner, requestId: crypto.randomUUID() }
    try {
      // A read in this release's own registry, or it is no read smoke (a missing tool fails here too).
      const auditClass = kernel.registry.get(item.tool)?.auditClass
      if (auditClass !== 'read') {
        throw new Error(
          auditClass
            ? `not a read tool (audit class ${auditClass})`
            : 'no such tool in this release',
        )
      }
      const input = typeof item.input === 'function' ? item.input(outputs) : item.input
      const out = await kernel.registry.execute(item.tool, input, ctx)
      outputs[name] = out
      results.push({ tool: name, ok: true, summary: summarize(out) })
    } catch (err) {
      results.push({ tool: name, ok: false, error: errorText(err) })
    }
  }
  writeFileSync(outPath, JSON.stringify(results, null, 2))
  console.info(
    `[rehearsal] smoke: ${results.filter((r) => r.ok).length}/${results.length} read tools ok`,
  )
}

async function main(argv: string[]): Promise<number> {
  const [cmd, arg] = argv
  if (cmd === 'seed' && arg) await seed(arg)
  else if (cmd === 'smoke' && arg) await smoke(arg)
  else {
    console.error('usage: upgrade-rehearsal-release seed <owner-email> | smoke <out.json>')
    return 2
  }
  return 0
}

try {
  process.exit(await main(process.argv.slice(2).filter((a) => a !== '--')))
} catch (err) {
  console.error(`[rehearsal] ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
  process.exit(1)
}
