import type { ZodType } from 'zod'
import { officialHost } from './host'

/**
 * Tools of an official module (plan/phase-module-repos.md §4 step 1, "types"): the descriptor the
 * module returns from `tools(ctx)`, who a call runs as, and how a tool refuses a call. Structurally
 * the kernel's own types (src/lib/kernel/types.ts); src/lib/module-host/official-sdk.ts proves at
 * compile time that the host accepts exactly these.
 */

export type PrincipalKind = 'human' | 'coworker' | 'agent' | 'service'
export type AuditClass = 'read' | 'mutate' | 'external'
export type ApprovalRisk = 'internal' | 'public' | 'external' | 'destructive'

export type ToolPrincipal = {
  id: string
  kind: PrincipalKind
  roles: string[]
  /** Provenance only (never a permission): `brain` = the company brain; `module` = a module, with moduleId. */
  via?: 'brain' | 'module'
  agentId?: string
  moduleId?: string
}

export type ToolContext = {
  principal: ToolPrincipal
  requestId: string
  conversation?: { agentId: string; sessionId: string }
}

export type ToolDescriptor = {
  /** "namespace.toolname"; the namespace is the module id. */
  name: string
  /** The owning module id. */
  module: string
  summary: string
  inputSchema: ZodType
  outputSchema?: ZodType
  permission: { roles: string[] }
  auditClass: AuditClass
  /** Required for every tool the approval policy gates. */
  approvalRisk?: ApprovalRisk
  approvalAlways?: true
  /** Required for every non-read tool: one short past-tense sentence for the audit trail (never secrets). */
  activity?(input: unknown, output: unknown): string
  handler: (ctx: ToolContext, input: unknown) => Promise<unknown>
}

/**
 * The kernel problem codes a module tool may refuse with. A subset of the kernel's codes (the ones
 * that describe a refused call, not kernel machinery); adding one is a minor SDK change.
 */
export const TOOL_ERROR_CODES = [
  'permission_denied',
  'invalid_input',
  'not_configured',
  'no_person',
  'module_inactive',
  'module_switched_off',
  'approval_required',
] as const
export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number]

/** The error to throw from a handler: the host's KernelError, so the call answers with that problem code. */
export function toolError(code: ToolErrorCode, message: string, details?: Record<string, unknown>): Error {
  return officialHost().toolError(code, message, details)
}
