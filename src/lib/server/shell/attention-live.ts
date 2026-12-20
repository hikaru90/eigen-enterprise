import type { ShellAttention, ShellAttentionPort } from '$lib/kernel/shell-tools'
import type { ToolContext } from '$lib/kernel/types'
import { randomUUID } from 'node:crypto'
import { personFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { buildShellAttention, NO_ATTENTION, type ShellAttentionOptions } from './attention'

/**
 * Production wiring of shell.attention: the app kernel's activations and registry, every module
 * read as the caller (their roles, their access).
 */
async function attentionAs(ctx: ToolContext, opts: ShellAttentionOptions): Promise<ShellAttention> {
  const kernel = await appKernel()
  return buildShellAttention(
    {
      now: () => new Date(),
      active: async (id) => await kernel.activations.get(id),
      userId: ctx.principal.id,
      admin: ctx.principal.roles.includes('admin'),
      run: async <T,>(tool: string, input: unknown) => (await kernel.registry.execute(tool, input, ctx)) as T,
    },
    opts,
  )
}

/** The live port behind shell.attention (Messages counted too: the CLI and the agent have no live counter). */
export const liveShellAttentionPort: ShellAttentionPort = {
  attention: (ctx) => attentionAs(ctx, { messages: true }),
}

/**
 * The sidebar's figures for the signed-in person (the nucleus layout): the same reads as
 * shell.attention, as them, without Messages (the shell keeps its own live Messages counter).
 * Never rejects: a module's failure is in `failed` (logged there); anything before the reads
 * (the person's roles, the kernel) failing is logged here and reported the same way.
 */
export async function sidebarAttentionFor(userId: string): Promise<ShellAttention> {
  try {
    const person = await personFor(userId)
    if (!person) return NO_ATTENTION
    const ctx: ToolContext = { principal: { id: person.id, kind: 'human', roles: person.roles }, requestId: randomUUID() }
    return await attentionAs(ctx, { messages: false })
  } catch (err) {
    console.error('[shell] the sidebar figures failed (shell.attention)', err)
    return { counts: [], attention: [], failed: [{ module: 'shell', error: err instanceof Error ? err.message : String(err) }] }
  }
}
