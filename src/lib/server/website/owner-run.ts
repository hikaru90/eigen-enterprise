import { randomUUID } from 'node:crypto'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext } from '$lib/kernel/types'
import { decideApprovalAsOwner } from '$lib/server/approvals/owner-decision'
import { appKernel } from '$lib/server/boot'
import { ensureSystemModulesActive } from '../../../../modules/index'

/**
 * Pages run every read and change through the kernel registry as the
 * signed-in owner (permission-checked, audited). The owner's click IS their
 * decision: when the approval mode gates the tool, the click is recorded as
 * their approval, then the tool runs (D11: owner clicks are human actions).
 * Core-owned (Settings, Domains and the Website module all use it); the
 * website's own error sentences live in modules/website/apps/app-errors.ts.
 */

function ownerCtx(user: { id: string }): ToolContext {
  return { principal: { id: user.id, kind: 'human', roles: ['admin'] }, requestId: randomUUID() }
}

/** The app's kernel with the company's system modules switched on (ensureSystemModulesActive). */
export async function systemModulesKernel() {
  const k = await appKernel()
  await ensureSystemModulesActive(k)
  return k
}

export async function ownerRun<T>(user: { id: string }, tool: string, input: unknown): Promise<T> {
  const k = await systemModulesKernel()
  try {
    return (await k.registry.execute(tool, input, ownerCtx(user))) as T
  } catch (err) {
    const approvalId =
      err instanceof KernelError && err.code === 'approval_required'
        ? err.details?.approvalId
        : undefined
    if (typeof approvalId !== 'string') throw err
    await decideApprovalAsOwner(k.registry, user, approvalId, 'approved')
    return (await k.registry.execute(tool, input, ownerCtx(user))) as T
  }
}
