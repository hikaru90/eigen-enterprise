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
  // co-workers on the SDK: a co-worker principal without its user id or agent id (coworkerPrincipal).
  'invalid_principal',
] as const
export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number]

/** The error to throw from a handler: the host's KernelError, so the call answers with that problem code. */
export function toolError(code: ToolErrorCode, message: string, details?: Record<string, unknown>): Error {
  return officialHost().toolError(code, message, details)
}

/**
 * Appended (wave 3b): refusal codes beyond TOOL_ERROR_CODES, for a tool that names data that is not
 * there or that is already taken. `toolRefusal` takes either list; `toolError` stays as it was.
 */
export const MORE_TOOL_ERROR_CODES = ['data_not_found', 'data_conflict'] as const
export type AnyToolErrorCode = ToolErrorCode | (typeof MORE_TOOL_ERROR_CODES)[number]

export function toolRefusal(code: AnyToolErrorCode, message: string, details?: Record<string, unknown>): Error {
  return officialHost().toolError(code, message, details)
}

/**
 * The problem code of a refusal (`toolError` / `toolRefusal`, or one a registry call answered with:
 * the host's KernelError), or null for any other error. The host's class is not shared with a module
 * bundle, so a refusal is recognised by its name (`KernelError`, also the test kernel's) and code.
 */
export function toolErrorCode(err: unknown): string | null {
  if (!(err instanceof Error) || err.name !== 'KernelError') return null
  const code = (err as Error & { code?: unknown }).code
  return typeof code === 'string' ? code : null
}

/** The structured details of a refusal (see toolErrorCode); undefined for any other error. */
export function toolErrorDetails(err: unknown): Record<string, unknown> | undefined {
  return toolErrorCode(err) === null ? undefined : (err as Error & { details?: Record<string, unknown> }).details
}

// ── drive on the SDK (appended): a refusal's HTTP status ────────────────────────────────────────
/**
 * The HTTP status a refusal answers with (the host's KernelError carries its problem JSON: 403 for
 * permission_denied, 404 for unknown_tool, … — the core's one table), or null for any other error.
 * A refusal without a problem status (a stand-in) answers 500, as the core does for an unmapped code.
 */
export function toolErrorStatus(err: unknown): number | null {
  if (toolErrorCode(err) === null) return null
  const problem = (err as Error & { toProblemJson?: () => { status?: unknown } }).toProblemJson?.()
  return typeof problem?.status === 'number' ? problem.status : 500
}
