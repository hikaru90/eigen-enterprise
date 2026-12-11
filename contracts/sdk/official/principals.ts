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

// ── messages on the SDK (appended) ──
/** The company brain is acting as this person (the core's `isViaBrain`; provenance, never a permission). */
export function isViaBrain<P extends Pick<ToolPrincipal, 'via' | 'agentId'>>(principal: P): principal is P & { via: 'brain'; agentId: string } {
  return principal.via === 'brain'
}
