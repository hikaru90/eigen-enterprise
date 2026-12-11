import type { OfficialModuleContext } from 'eigen-sdk/official'

/**
 * The context the core's module host gave this module (official.ts binds it when the host asks for
 * the tools, before any request). Route files and the lazily imported live wiring read it here; the
 * module's own bundle shares this one binding. Unbound = loud failure, never a stand-in.
 */
let bound: OfficialModuleContext | null = null

export function bindCoworkersContext(ctx: OfficialModuleContext): void {
  bound = ctx
}

export function coworkersContext(): OfficialModuleContext {
  if (!bound) throw new Error('coworkers: the module context is not bound (the core’s module host binds it when it loads the module)')
  return bound
}
