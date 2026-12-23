/**
 * Background ticks owned by an official module loaded from its bundle
 * (plan/phase-module-releases.md §10 step 5, like module-jobs.ts): the core
 * must not import the module, so the module provides its tick from `start()`
 * and takes it back in `stop()`. The job-queue tick runs it; a module that is
 * not loaded has no background work.
 */
export type ModuleTick = (now?: () => Date) => Promise<unknown>

const ticks = new Map<string, ModuleTick>()

/** Provides module `moduleId`'s tick; returns the undo for the module's `stop()`. */
export function provideModuleTick(moduleId: string, tick: ModuleTick): () => void {
  if (ticks.has(moduleId)) throw new Error(`module ${moduleId} already provides a tick`)
  ticks.set(moduleId, tick)
  return () => {
    if (ticks.get(moduleId) === tick) ticks.delete(moduleId)
  }
}

/** Module `moduleId`'s tick, or null while that module is not loaded. */
export function moduleTick(moduleId: string): ModuleTick | null {
  return ticks.get(moduleId) ?? null
}

/** Every module that provides a tick now (loaded and started). */
export function moduleTickIds(): string[] {
  return [...ticks.keys()]
}
