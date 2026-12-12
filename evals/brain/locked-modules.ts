import { randomUUID } from 'node:crypto'
import type { KernelRegistry } from '$lib/kernel/registry'
import type { OfficialToolContext } from '$lib/module-host/context'
import type { DriveFilesPort } from '../../contracts/sdk/official/published/drive/ports'
import { getPort } from '$lib/module-host/ports'

/**
 * The official modules the brain eval reaches, now that they ship from their own repos
 * (modules.lock.json, plan/phase-module-repos.md; hikaru90/ee-mod-<id>): their verified bundles, of
 * which only the definition (manifest, tools, ports, start) is importable — never their services.
 * They are registered on the eval's booted kernel (registerOfficialModulesFromSource, with their
 * module databases) and reached through their registry tools, run as the person the way a click or
 * `ee` runs them, and through their ports (drive.files).
 */

/**
 * Drive's drive.files port (readText, readFile …), as the booted kernel's Drive provides it (the
 * harness registered the bundle; looked up against the kernel's activations).
 */
export async function driveFiles(): Promise<DriveFilesPort & { readFile: DriveFilesPort['readFile'] }> {
  return getPort<DriveFilesPort>('drive.files')
}

/**
 * Runs registry tool `tool` as the member `userId` (a person's own click or `ee` call): their roles,
 * their RLS session. A tool the company's approval mode gates (coworkers.create in 'ask') waits for an
 * approval as it does in the app; with `approvedBy`, that member approves it (kernel.approvals_decide,
 * as on the approvals screen) and the call runs again. Without it the approval error is thrown.
 */
export async function runAsPerson<T = unknown>(
  registry: Pick<KernelRegistry, 'execute'>,
  userId: string,
  tool: string,
  input: Record<string, unknown>,
  opts: { approvedBy?: string } = {},
): Promise<T> {
  const { KernelError } = await import('$lib/kernel/errors')
  try {
    return await runOnce<T>(registry, userId, tool, input)
  } catch (err) {
    const approvalId = err instanceof KernelError && err.code === 'approval_required' ? err.details?.approvalId : undefined
    if (!opts.approvedBy || typeof approvalId !== 'string') throw err
    await runOnce(registry, opts.approvedBy, 'kernel.approvals_decide', { approval_id: approvalId, decision: 'approved' })
    return runOnce<T>(registry, userId, tool, input)
  }
}

async function runOnce<T>(registry: Pick<KernelRegistry, 'execute'>, userId: string, tool: string, input: Record<string, unknown>): Promise<T> {
  const { personFor } = await import('$lib/server/auth/user-role')
  const { withEvalDb } = await import('../harness/eval-context')
  const person = await personFor(userId)
  if (!person) throw new Error(`evals/brain: ${userId} is no member, so cannot run ${tool}`)
  return (await withEvalDb(userId, () =>
    registry.execute(tool, input, { principal: { id: person.id, kind: 'human', roles: person.roles }, requestId: randomUUID() }),
  )) as T
}

/** The id a tool answered with under `key` (e.g. { conversation: { id } }); fails loud on another shape. */
export function idIn(out: unknown, key: string, tool: string): string {
  const inner = (out as Record<string, unknown> | null)?.[key] as { id?: unknown } | undefined
  if (typeof inner?.id !== 'string') throw new Error(`evals/brain: ${tool} answered without ${key}.id: ${JSON.stringify(out)?.slice(0, 300)}`)
  return inner.id
}

/** The co-worker turns (CoworkerTurnsHandle in hikaru90/ee-mod-coworkers) as the suite uses them. */
export type CoworkerTurnsHandle = { stop(): void; turns: { idle(): Promise<void> } }

type CoworkersDefinition = { start?: (ctx: unknown) => void; stop?: () => void }

/**
 * Starts the co-worker turns as the module host does at boot: the coworkers bundle's start(ctx)
 * (its context as the host gives it, on the booted kernel), which starts the turns on the process's
 * agent runtime and keeps the handle on globalThis.__eeCoworkerTurns. Waits for that handle (30 s,
 * then fails loud); stop() is the bundle's stop().
 */
export async function startLockedCoworkerTurns(kernel: OfficialToolContext): Promise<CoworkerTurnsHandle> {
  const { officialModuleContext } = await import('$lib/module-host/context')
  const { officialSdkServices } = await import('$lib/module-host/official-sdk')
  const { loadOfficialDefinition } = await import('$lib/module-host/source')
  const definition = (await loadOfficialDefinition('coworkers')) as unknown as CoworkersDefinition
  if (!definition.start || !definition.stop) throw new Error('evals/brain: the coworkers bundle has no start/stop')
  const db = () => {
    throw new Error('evals/brain: the coworkers module has no module database here (its tables are core tables)')
  }
  const host = globalThis as { __eeCoworkerTurns?: CoworkerTurnsHandle }
  const before = host.__eeCoworkerTurns
  definition.start({ ...officialModuleContext(kernel), db, ...officialSdkServices('coworkers', kernel, db) })
  const deadline = Date.now() + 30_000
  while (!host.__eeCoworkerTurns || host.__eeCoworkerTurns === before) {
    if (Date.now() > deadline) {
      definition.stop()
      throw new Error('evals/brain: the coworkers bundle did not start its turns within 30 s (see the [coworkers] log above)')
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  const handle = host.__eeCoworkerTurns
  return { turns: handle.turns, stop: () => definition.stop!() }
}
