import { InMemoryApprovalModeStore, InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { officialModuleContext } from '$lib/module-host/context'
import { officialSdkServices } from '$lib/module-host/official-sdk'
import { providePort } from '$lib/module-host/ports'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { buildKernel } from '../../../../modules/index'

/**
 * The Drive module (hikaru90/ee-mod-drive, pinned in modules.lock.json) as the core's Postgres specs
 * drive it: its verified bundle with the context the module host gives it (the core's services, no
 * module database: Drive's tables are core tables), its ports provided (they need the context: ctx.blobs), `start`
 * when a spec asks for it, and its tools callable as a signed-in member, the way a
 * click or the CLI reaches them (the registry's own pipeline is the kernel's specs').
 */
export type DriveBundle = {
  /** Runs Drive's start(ctx) as the module host does at boot (the Memory re-index job handler, its tick). */
  start(): void
  /** Runs Drive tool `name` as the member `userId`, past the registry (its handler with the parsed input). */
  call<T = unknown>(name: string, userId: string, input: unknown): Promise<T>
  stop(): void
}

type DriveDefinition = {
  manifest: unknown
  tools: (ctx: unknown) => unknown[] | Promise<unknown[]>
  ports?: (ctx: unknown) => Record<string, unknown> | Promise<Record<string, unknown>>
  start?: (ctx: unknown) => void
  stop?: () => void
}

/** Loads the bundle with its context and provides its ports (drive.files …); `start` is the caller's. */
export async function loadDriveBundle(
  /** A spec's own services over the host's (e.g. ctx.blobs' storage admin, ctx.auth's roles). */
  override: (ctx: Record<string, unknown>) => Record<string, unknown> = (ctx) => ctx,
): Promise<DriveBundle & { tools: ToolDescriptor[]; manifest: { tools: string[]; approvalGated?: string[] } }> {
  const kernel = buildKernel({
    activations: new InMemoryActivationStore(),
    eventSink: new InMemoryEventSink(),
    approvalStore: new InMemoryApprovalStore(),
    approvalMode: new InMemoryApprovalModeStore('ask'),
    vcsCommitter: null,
  })
  await kernel.activations.set('drive', true)
  const db = () => {
    throw new Error('drive-bundle-fixture: Drive has no module database here (its tables are core tables)')
  }
  const ctx = override({ ...officialModuleContext(kernel), db, ...officialSdkServices('drive', kernel, db) })
  const definition = (await loadOfficialDefinition('drive')) as unknown as DriveDefinition
  if (!definition.start || !definition.stop) throw new Error('drive-bundle-fixture: the drive bundle has no start/stop')
  const tools = (await definition.tools(ctx)) as ToolDescriptor[]
  for (const [name, impl] of Object.entries((await definition.ports?.(ctx)) ?? {})) providePort(name, impl, 'drive')
  return {
    tools,
    manifest: definition.manifest as { tools: string[]; approvalGated?: string[] },
    start: () => definition.start!(ctx),
    async call<T>(name: string, userId: string, input: unknown): Promise<T> {
      const tool = tools.find((t) => t.name === name)
      if (!tool) throw new Error(`drive-bundle-fixture: the drive bundle has no tool ${name}`)
      const toolCtx: ToolContext = { principal: { id: userId, kind: 'human', roles: ['member'] }, requestId: `drive-${userId}` }
      return (await tool.handler(toolCtx, tool.inputSchema.parse(input))) as T
    },
    stop: () => definition.stop!(),
  }
}

/** loadDriveBundle, then start() as at boot. */
export async function startDriveBundle(): Promise<DriveBundle> {
  const bundle = await loadDriveBundle()
  bundle.start()
  return bundle
}
