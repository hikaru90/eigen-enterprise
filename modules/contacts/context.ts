import type { OfficialModuleContext } from 'eigen-sdk/official'

/**
 * The context the core's module host gave this module (official.ts binds it when the host asks for
 * the tools, before any request). Route files get a request event, not a context, so the pages and
 * endpoints read it here; the module's own bundle shares this one binding. Unbound = loud failure,
 * never a stand-in (a page served before the module loaded, or a spec that wires no context).
 */
let bound: OfficialModuleContext | null = null

export function bindContactsContext(ctx: OfficialModuleContext): void {
  bound = ctx
}

export function contactsContext(): OfficialModuleContext {
  if (!bound) throw new Error('contacts: the module context is not bound (the core’s module host binds it when it loads the module)')
  return bound
}
