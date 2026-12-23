import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'

/**
 * A module's own tables (plan/phase-module-tables.md T3): removing a module keeps its Postgres
 * schema mod_<id>; deleting that data is a separate, explicit action. Admins only. The delete is
 * confirmed by naming the module twice (module_id and confirm), refused while the module is
 * installed, and gated like every destructive tool. Settings → Modules is a client of these tools;
 * the CLI and the agent get the same.
 */

export const KERNEL_MODULE_DATA_TOOL_NAMES = ['kernel.module_data_list', 'kernel.module_data_delete'] as const

export type ModuleDataView = {
  /** The kernel module id (a company module's is `x-<id>`). */
  moduleId: string
  /** Its schema in the company database, `mod_<id>`. */
  schema: string
  tables: number
  bytes: number
  /** Still installed: its data is in use and cannot be deleted here. */
  installed: boolean
  /** It holds the company's books, which must be kept (§ 147 AO): never deleted here. */
  bookkeeping: boolean
}

export type ModuleDataPort = {
  list(): Promise<ModuleDataView[]>
  /** Drops the schema, its role and its migration bookkeeping. */
  remove(moduleId: string): Promise<{ schemaDropped: boolean; roleDropped: boolean; migrations: number }>
}

const viewSchema = z.object({
  moduleId: z.string(),
  schema: z.string(),
  tables: z.number(),
  bytes: z.number(),
  installed: z.boolean(),
  bookkeeping: z.boolean(),
})
const moduleId = z.string().min(2).max(40).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/)
const deleteInput = z
  .object({
    module_id: moduleId,
    /** The module id again: the explicit confirmation that this data goes for good. */
    confirm: z.string(),
  })
  .strict()

function admin(ctx: ToolContext): void {
  if (!ctx.principal.roles.includes('admin')) {
    throw new KernelError('permission_denied', 'Only an admin can see or delete the data of removed modules.')
  }
}

export function createModuleDataTools(deps: { port: ModuleDataPort }): ToolDescriptor[] {
  const { port } = deps
  return [
    {
      name: 'kernel.module_data_list',
      module: 'kernel',
      summary:
        'Every module’s own tables in the company database (its schema mod_<id>): how many tables, how big, and whether the module is still installed. A removed module’s data stays until an admin deletes it (kernel.module_data_delete); `bookkeeping`: it holds the company’s books and is never deleted. Admins only.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ modules: z.array(viewSchema) }),
      permission: { roles: ['admin'] },
      handler: async (ctx) => {
        admin(ctx)
        return { modules: await port.list() }
      },
    },
    {
      name: 'kernel.module_data_delete',
      module: 'kernel',
      summary:
        'Delete a REMOVED module’s own tables for good: its schema mod_<id> with every row, its database login and its migration records. Refused while the module is installed (remove it first), and for a module that holds the company’s books. Confirm by giving the module id twice (module_id and confirm). Cannot be undone; a backup taken before still holds it. Admins only.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: (input) => {
        const module = (input as { module_id?: string }).module_id
        return module ? fact('activity_kernel_module_data_delete', { module }) : fact('activity_kernel_module_data_delete_unknown')
      },
      inputSchema: deleteInput,
      outputSchema: z.object({
        moduleId: z.string(),
        schemaDropped: z.boolean(),
        roleDropped: z.boolean(),
        migrations: z.number(),
      }),
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        admin(ctx)
        const { module_id, confirm } = deleteInput.parse(input)
        if (confirm !== module_id) {
          throw new KernelError(
            'invalid_input',
            `To delete the data of ${module_id}, confirm with its id (confirm: "${module_id}"); nothing was deleted.`,
          )
        }
        const found = (await port.list()).find((m) => m.moduleId === module_id)
        if (!found) throw new KernelError('invalid_input', `Module ${module_id} has no stored tables; nothing was deleted.`)
        if (found.installed) {
          throw new KernelError(
            'invalid_input',
            `Module ${module_id} is still installed, so its data is in use; remove the module first. Nothing was deleted.`,
          )
        }
        if (found.bookkeeping) {
          throw new KernelError(
            'invalid_input',
            `Module ${module_id} holds the company’s books, which must be kept (§ 147 AO); nothing was deleted. Install it again to read them.`,
          )
        }
        return { moduleId: module_id, ...(await port.remove(module_id)) }
      },
    },
  ]
}
