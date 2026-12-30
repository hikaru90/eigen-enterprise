import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { SECRET_KINDS, vaultRef, type SecretKind } from '$lib/secrets/refs'
import { KernelError } from './errors'
import { actsAsMember, isDirectHuman } from './principals'

/**
 * Settings → Passwords and keys: what the secret vault keeps for a person (src/lib/server/secrets). A
 * password or key written to the assistant lands there by itself; here its owner sees which ones there
 * are, adds one and deletes one. No tool returns a value: it only ever goes into another tool's secret
 * field, on this server.
 */
export const KERNEL_SECRET_TOOL_NAMES = ['settings.secrets_list', 'settings.secret_add', 'settings.secret_delete'] as const

const MODULE_ID = 'kernel'

const entrySchema = z.object({
  ref: z.string(),
  kind: z.enum(SECRET_KINDS),
  label: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
})
export type KeptSecret = z.infer<typeof entrySchema>

const addInput = z.object({
  label: z.string().trim().min(1).max(80).describe('What it is for, in the person’s words.'),
  // Named `secret` so every log, approval record and error hides it (redactForLog goes by the field's name).
  secret: z.string().min(1).max(16 * 1024),
}).strict()

const REF = new RegExp(`^secret://(?:${SECRET_KINDS.join('|')})-([0-9a-f]{12})$`)
const deleteInput = z.object({ ref: z.string().regex(REF, 'a reference as settings.secrets_list shows it') }).strict()

export type SecretsPort = {
  list(userId: string): Promise<Array<{ id: string; kind: SecretKind; label: string | null; createdAt: Date; lastUsedAt: Date | null }>>
  add(input: { userId: string; label: string; value: string }): Promise<string>
  remove(userId: string, id: string): Promise<boolean>
}

function requirePerson(ctx: ToolContext, tool: string): void {
  if (!isDirectHuman(ctx.principal)) {
    throw new KernelError('permission_denied', `${tool} is for the person themself (Settings → Passwords and keys)`)
  }
}

export function createSecretTools({ port }: { port: SecretsPort }): ToolDescriptor[] {
  return [
    {
      name: 'settings.secrets_list',
      module: MODULE_ID,
      summary:
        'List the passwords and keys kept for you (Settings → Passwords and keys): ref (secret://…), kind, the label its owner gave it, when it was kept and last used. Never a value, and no tool returns one. To use one, pass its ref exactly as written in another tool’s password, key, token or secret field; the value is filled in on the server.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ secrets: z.array(entrySchema) }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => {
        if (!actsAsMember(ctx.principal)) throw new KernelError('permission_denied', 'settings.secrets_list lists a member’s own secrets')
        const rows = await port.list(ctx.principal.id)
        return {
          secrets: rows.map((r) => ({
            ref: vaultRef(r.kind, r.id),
            kind: r.kind,
            label: r.label,
            createdAt: r.createdAt.toISOString(),
            lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
          })),
        }
      },
    },
    {
      name: 'settings.secret_add',
      module: MODULE_ID,
      summary:
        'Keep a password or key for yourself: {label, secret}. It is sealed on this server and never shown again; returns its ref (secret://…) to use in its place. Only the person themself: an agent never asks for the value.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_settings_secret_add'),
      inputSchema: addInput,
      outputSchema: z.object({ ref: z.string() }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.secret_add')
        const { label, secret } = addInput.parse(input)
        return { ref: await port.add({ userId: ctx.principal.id, label, value: secret }) }
      },
    },
    {
      name: 'settings.secret_delete',
      module: MODULE_ID,
      summary:
        'Delete a password or key kept for you: {ref}. Its reference stops working everywhere it is written; where a tool already used the value, nothing changes. Only the person themself. deleted: false when there was none.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: () => fact('activity_settings_secret_delete'),
      inputSchema: deleteInput,
      outputSchema: z.object({ deleted: z.boolean() }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.secret_delete')
        const id = REF.exec(deleteInput.parse(input).ref)![1]!
        return { deleted: await port.remove(ctx.principal.id, id) }
      },
    },
  ]
}
