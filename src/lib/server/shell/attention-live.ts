import type { ShellAttention, ShellAttentionPort } from '$lib/kernel/shell-tools'
import type { ToolContext } from '$lib/kernel/types'
import { appKernel } from '$lib/server/boot'
import { buildShellAttention, type ShellAttentionOptions } from './attention'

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
