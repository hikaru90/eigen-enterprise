import type { ToolPrincipal } from './tools'

/**
 * Who a tool call is, as an official module asks it (plan/phase-module-repos.md, "auth/principals").
 * The core's own rule (src/lib/kernel/principals.ts `actsAsMember`); src/lib/module-host/official-sdk.ts
 * proves at compile time that both take the same principal.
 *
 * Imports only SDK types: vendorable as is.
 */

/**
 * The call acts as a company member: a person (themselves, or the company brain acting as them —
 * the principal IS the person) or an AI co-worker on its own seat. An `agent` or `service` principal
 * is not a member; a module decides for itself what such a caller may do.
 */
export function actsAsMember(principal: Pick<ToolPrincipal, 'kind'>): boolean {
  return principal.kind === 'human' || principal.kind === 'coworker'
}

// ── appended (website on the SDK): the person's own click, and who a call is in the audit's words ──

/** The company brain carried the call for its person (`via: 'brain'`). */
export function isViaBrain(principal: Pick<ToolPrincipal, 'via'>): boolean {
  return principal.via === 'brain'
}

/**
 * The person themselves, at their own keyboard (a session, a route, the CLI) — not the brain acting
 * for them. Guards for a person's own click (server changes, D11) ask this, never `kind === 'human'`.
 */
export function isDirectHuman(principal: Pick<ToolPrincipal, 'kind' | 'via'>): boolean {
  return principal.kind === 'human' && principal.via === undefined
}

/** `kind:id`, plus `via brain:<agent>` / `via module:<id>` when something carried the call (the kernel's principalRef). */
export function principalRef(principal: ToolPrincipal): string {
  const own = `${principal.kind}:${principal.id}`
  if (principal.via === 'module' && principal.moduleId) return `${own} via module:${principal.moduleId}`
  return principal.via === 'brain' ? `${own} via brain:${principal.agentId}` : own
}
