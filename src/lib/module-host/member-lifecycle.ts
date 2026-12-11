import { officialModulesReady } from './mount-table'

/**
 * The host side of the member lifecycle hooks (contracts/sdk/official/lifecycle.ts). The loader
 * registers each loaded official module's hooks with its context (and clears them when it
 * unmounts the module); the core's removal flow (members.remove → the member store's
 * removeMember) calls runMemberRemoved BEFORE it deletes the account.
 *
 * Decision (plan/progress.md 2026-12-11): a failing hook BLOCKS the removal. Every module's hook
 * runs (one failing does not skip the others, so the retry has less to do), each failure is logged
 * with the module id, and then the removal throws one error naming every failed module. The
 * member stays a member until all hooks succeed — never a removed member whose data silently stays
 * behind in a module schema. Hooks are idempotent by contract, so the retry runs them all again.
 */

type Hook = (ctx: unknown, event: { memberId: string }) => Promise<void>
const hooks = new Map<string, { memberRemoved: Hook; ctx: unknown }>()

export function setMemberLifecycle(
  moduleId: string,
  lifecycle: { memberRemoved?: Hook } | undefined,
  ctx: unknown,
): void {
  if (lifecycle?.memberRemoved) hooks.set(moduleId, { memberRemoved: lifecycle.memberRemoved, ctx })
  else hooks.delete(moduleId)
}

export function clearMemberLifecycle(moduleId: string): void {
  hooks.delete(moduleId)
}

/** The modules with a memberRemoved hook right now (for diagnostics and specs). */
export function memberLifecycleModules(): string[] {
  return [...hooks.keys()].sort()
}

export class MemberRemovalBlockedError extends Error {
  constructor(
    readonly memberId: string,
    readonly failures: { moduleId: string; error: Error }[],
  ) {
    super(
      `removing member ${memberId} was stopped: ${failures.length === 1 ? 'module' : 'modules'} ${failures.map((f) => f.moduleId).join(', ')} could not delete their data of this member (${failures.map((f) => `${f.moduleId}: ${f.error.message}`).join('; ')}). The member was not removed; try again.`,
    )
    this.name = 'MemberRemovalBlockedError'
  }
}

/**
 * Calls every loaded module's memberRemoved hook for this member. Waits for the boot's module load
 * first, so a removal right after a restart cannot run before the modules are there. Throws
 * MemberRemovalBlockedError when any hook failed.
 */
export async function runMemberRemoved(
  memberId: string,
  log: (line: string, err: unknown) => void = (line, err) => console.error(line, err),
): Promise<{ modules: string[] }> {
  if (!memberId) throw new Error('runMemberRemoved: no member id')
  await officialModulesReady()
  const failures: { moduleId: string; error: Error }[] = []
  const ran: string[] = []
  for (const [moduleId, h] of [...hooks.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    try {
      await h.memberRemoved(h.ctx, { memberId })
      ran.push(moduleId)
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err))
      log(`[modules] ${moduleId}: memberRemoved failed for member ${memberId}; the removal is blocked`, error)
      failures.push({ moduleId, error })
    }
  }
  if (failures.length > 0) throw new MemberRemovalBlockedError(memberId, failures)
  return { modules: ran }
}
