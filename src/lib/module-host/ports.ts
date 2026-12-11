import { KernelError } from '$lib/kernel/errors'
import type { ActivationStore } from '$lib/kernel/modules'

/**
 * The port registry (plan/phase-module-releases.md §11): in-process capabilities modules give each
 * other. A port is named `<provider-id>.<name>`; its TypeScript type lives in `src/lib/ports/`
 * (types only, part of the host surface), so provider and consumer never import each other.
 *
 * - An official module provides its ports from `official.ts` (`ports(ctx)`); the loader registers
 *   them on load and swap and withdraws them on swap-out and failure-restore.
 * - A static core module (still in modules/index.ts) calls `providePort` itself.
 * - A consumer calls `ctx.ports.get(name)` (or `getPort`) AT CALL TIME, never caching the result,
 *   so a provider's version swap is picked up. Missing or switched off → `port_unavailable`.
 *
 * In-process state, one per server (like the mount table).
 */
type Provided = { impl: unknown; provider: string }

const ports = new Map<string, Provided>()
const watchers = new Map<string, Set<() => void>>()

/** Tells `name`'s watchers that its provider changed (each one's failure is logged; the rest still hear). */
function changed(name: string): void {
  for (const cb of [...(watchers.get(name) ?? [])])
    try {
      cb()
    } catch (err) {
      console.error(`[ports] a watcher of port ${name} failed`, err)
    }
}

/**
 * Calls `cb` whenever port `name` is (re)provided or withdrawn (a module load, version swap,
 * rollback or failure-restore), so a consumer holding something long-lived from it (a subscription)
 * re-acquires it. Returns the unsubscribe.
 */
export function onPortChange(name: string, cb: () => void): () => void {
  let set = watchers.get(name)
  if (!set) watchers.set(name, (set = new Set()))
  set.add(cb)
  return () => {
    set.delete(cb)
  }
}
let boundActivations: Pick<ActivationStore, 'get'> | null = null

/** The activation store `getPort` checks providers against (the loader and from-source registration bind the kernel's). */
export function bindPortActivations(activations: Pick<ActivationStore, 'get'>): void {
  boundActivations = activations
}

/** The bound activation store (embeds check their module against it too); loud when none is bound. */
export function boundModuleActivations(): Pick<ActivationStore, 'get'> {
  if (!boundActivations)
    throw new Error(
      'no activation store is bound for official modules (the module loader or the from-source registration binds the kernel’s)',
    )
  return boundActivations
}

const PORT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** Registers (or, for the same provider, replaces) port `name`. */
export function providePort(name: string, impl: unknown, providerModuleId: string): void {
  if (!PORT_NAME.test(name) || name.split('.')[0] !== providerModuleId)
    throw new Error(
      `module ${providerModuleId} cannot provide port "${name}": a port is named <provider-id>.<name>, here ${providerModuleId}.<name> (lowercase, dashes)`,
    )
  if (impl === undefined || impl === null)
    throw new Error(`module ${providerModuleId}: port ${name} has no implementation`)
  const held = ports.get(name)
  if (held && held.provider !== providerModuleId)
    throw new Error(`port ${name} is already provided by module ${held.provider}`)
  ports.set(name, { impl, provider: providerModuleId })
  if (held?.impl !== impl) changed(name)
}

/** Removes every port `moduleId` provides; returns their names. */
export function withdrawPorts(moduleId: string): string[] {
  const out: string[] = []
  for (const [name, p] of ports)
    if (p.provider === moduleId) {
      ports.delete(name)
      out.push(name)
      changed(name)
    }
  return out.sort()
}

/** The ports a module provides right now (names, sorted). */
export function providedPorts(moduleId: string): string[] {
  return [...ports]
    .filter(([, p]) => p.provider === moduleId)
    .map(([n]) => n)
    .sort()
}

/**
 * The implementation of port `name`, looked up now. Rejects with `port_unavailable` when no module
 * provides it, or when its provider is switched off.
 */
export async function getPort<T = unknown>(
  name: string,
  activations?: Pick<ActivationStore, 'get'>,
): Promise<T> {
  const held = ports.get(name)
  if (!held)
    throw new KernelError(
      'port_unavailable',
      `Port ${name} is not available: no loaded module provides it (is module ${name.split('.')[0]} installed?).`,
      { port: name },
    )
  const store = activations ?? boundModuleActivations()
  if (!(await store.get(held.provider)))
    throw new KernelError(
      'port_unavailable',
      `Port ${name} is not available: module ${held.provider}, which provides it, is switched off.`,
      { port: name, module: held.provider },
    )
  return held.impl as T
}

export type PortAccess = { get: <T = unknown>(name: string) => Promise<T>; onChange: (name: string, cb: () => void) => () => void }

/** `ctx.ports`: every `get` looks the port up at call time, against `activations`. */
export const portAccess = (activations: Pick<ActivationStore, 'get'>): PortAccess => ({
  get: <T>(name: string) => getPort<T>(name, activations),
  onChange: (name, cb) => onPortChange(name, cb),
})

/** Test seam: forget every port and the bound store. */
export function clearPorts(): void {
  ports.clear()
  watchers.clear()
  boundActivations = null
}
