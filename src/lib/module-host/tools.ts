import { fact } from '$lib/i18n/stored-fact'
import type { ModuleReleaseStatus } from './boot'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { officialModuleId, officialModuleVersion } from '../../../contracts/official-module'

/**
 * The official-module releases as registry tools (plan/phase-module-releases.md §9): read what
 * runs, install a version of one module, roll it back to the version before, all while the app
 * runs. Owner or admin; install and rollback always wait for a person's approval.
 */

export const KERNEL_MODULE_RELEASE_TOOL_NAMES = [
  'kernel.module_release_status',
  'kernel.module_release_install',
  'kernel.module_release_rollback',
  'kernel.module_release_available',
] as const

export type ModuleReleasePort = {
  /** Whether this person is the owner or an admin (Settings → Updates' capability). */
  canManage(userId: string): Promise<boolean>
  status(): Promise<ModuleReleaseStatus>
  install(
    id: string,
    version: string,
    by: string,
  ): Promise<{ id: string; version: string; previousVersion: string | null }>
  rollback(
    id: string,
    by: string,
  ): Promise<{ id: string; version: string; previousVersion: string }>
  available(
    id: string,
  ): Promise<{ id: string; source: string; released: string[]; local: string[] }>
}

const statusOutput = z.object({
  modules: z.array(
    z.object({
      id: z.string(),
      loaded: z
        .object({
          version: z.string(),
          mounts: z.array(z.object({ prefix: z.string(), kind: z.enum(['page', 'api']) })),
        })
        .nullable(),
      recorded: z
        .object({
          version: z.string(),
          previousVersion: z.string().nullable(),
          installedAt: z.string(),
          installedBy: z.string().nullable(),
        })
        .nullable(),
      distribution: z.string().nullable(),
      available: z.array(z.string()),
    }),
  ),
})
const installInput = z.object({ id: officialModuleId, version: officialModuleVersion }).strict()
const rollbackInput = z.object({ id: officialModuleId }).strict()
const availableInput = z.object({ id: officialModuleId }).strict()

async function manager(port: ModuleReleasePort, ctx: ToolContext): Promise<string> {
  if (ctx.principal.kind !== 'human')
    throw new KernelError(
      'no_person',
      'This runs as a person (their own capability); this call runs as no person.',
    )
  if (!(await port.canManage(ctx.principal.id)))
    throw new KernelError(
      'permission_denied',
      'Only the owner or an admin can see or change module releases.',
    )
  return ctx.principal.id
}

export function createModuleReleaseTools(deps: { port: ModuleReleasePort }): ToolDescriptor[] {
  const { port } = deps
  return [
    {
      name: 'kernel.module_release_status',
      module: 'kernel',
      summary:
        'Read the official modules’ releases: per module the version that runs (loaded, with the URL prefixes it owns), the recorded version and the one a rollback goes back to (recorded.previousVersion), the default version this core shipped (distribution), and the versions on this server that kernel.module_release_install can load (available). Owner or admin.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: statusOutput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx) => {
        await manager(port, ctx)
        return port.status()
      },
    },
    {
      name: 'kernel.module_release_install',
      module: 'kernel',
      summary:
        'Load another version of one official module into the running app, with no restart: its migrations run, its tools and pages swap in, and the version that ran before is kept as the rollback target. A version on this server (kernel.module_release_status’s `available`) loads as is; any other is downloaded from where the module releases (kernel.module_release_available’s `released`): its own repo when modules.lock.json pins it, else this server’s release source, refused unless its signature and checksum are the eigenEnterprise release key’s, and unpacked first. Owner or admin; waits for a person’s approval.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      approvalAlways: true,
      activity: (input: { id: string; version: string }) =>
        fact('activity_kernel_module_release_install', { version: input.version, module: input.id }),
      inputSchema: installInput,
      outputSchema: z.object({
        id: z.string(),
        version: z.string(),
        previousVersion: z.string().nullable(),
      }),
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = installInput.parse(input)
        const by = await manager(port, ctx)
        return port.install(i.id, i.version, `human:${by}`)
      },
    },
    {
      name: 'kernel.module_release_rollback',
      module: 'kernel',
      summary:
        'Put the version of one official module that ran before back into the running app (kernel.module_release_status’s recorded.previousVersion), with no restart. Refused when a migration applied since that version is -- ee:contract. Owner or admin; waits for a person’s approval.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      approvalAlways: true,
      activity: (input: { id: string }) =>
        fact('activity_kernel_module_release_rollback', { module: input.id }),
      inputSchema: rollbackInput,
      outputSchema: z.object({ id: z.string(), version: z.string(), previousVersion: z.string() }),
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = rollbackInput.parse(input)
        const by = await manager(port, ctx)
        return port.rollback(i.id, `human:${by}`)
      },
    },
    {
      name: 'kernel.module_release_available',
      module: 'kernel',
      summary:
        'Read which versions of one official module are released (`released`, oldest first): at its own repo’s v<version> releases when modules.lock.json pins it, else at this server’s release source (for a GitHub source the mod/<id>/v<version> releases), and which are already on this server (`local`). kernel.module_release_install takes any of them. Owner or admin.',
      auditClass: 'read',
      inputSchema: availableInput,
      outputSchema: z.object({
        id: z.string(),
        source: z.string(),
        released: z.array(z.string()),
        local: z.array(z.string()),
      }),
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = availableInput.parse(input)
        await manager(port, ctx)
        return port.available(i.id)
      },
    },
  ]
}
