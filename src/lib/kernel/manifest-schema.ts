import { toJSONSchema, z } from 'zod'

const ID_PATTERN = /^[a-z][a-z0-9-]*$/
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_-]*\.[a-z][a-zA-Z0-9_-]*$/
/** A tool namespace: exactly what TOOL_NAME_PATTERN allows before the "." (contribute-hub owns `contribute_hub.*`). */
const NAMESPACE_PATTERN = /^[a-z][a-z0-9_-]*$/
/** A brain source kind (src/lib/server/brain/intake/types.ts: sourceKind). */
const BRAIN_KIND_PATTERN = /^[a-z][a-z0-9_]*$/

/** Published plugin contract for `ModuleManifest` — validated at `ModuleRegistry.register()`. */
export const manifestSchema = z.object({
  id: z.string().regex(ID_PATTERN),
  name: z.string().min(1),
  version: z.string().regex(VERSION_PATTERN),
  description: z.string().min(1).optional(),
  /** Tool-name prefixes owned (omitted = [id]); must include id — checked at register(). */
  toolNamespaces: z.array(z.string().regex(NAMESPACE_PATTERN)).min(1).optional(),
  /** true = agent machinery, not an owner-facing module card. */
  internal: z.boolean().optional(),
  /** Module ids this module needs switched on to work (its dependencies); never its own id — checked at register(). */
  requires: z.array(z.string().regex(ID_PATTERN)).optional(),
  /** Empty is valid: a module may contribute no kernel tools (routes/settings only). */
  tools: z.array(z.string().regex(TOOL_NAME_PATTERN)),
  /** Its tools that wait on the approval mode (a loaded official module); each one is in `tools`. */
  approvalGated: z.array(z.string().regex(TOOL_NAME_PATTERN)).optional(),
  /** A system module: self-seeded active once (a loaded official module). */
  system: z.boolean().optional(),
  permissions: z.object({ roles: z.array(z.string()).min(1) }),
  /** The source kinds this module reports to the company brain (plan/phase-brain-wiki.md W1); omitted = none. */
  brain: z.object({ kinds: z.array(z.string().regex(BRAIN_KIND_PATTERN)).min(1) }).strict().optional(),
  /** Live ZodType — not JSON-Schema-able; accepted and ignored here. */
  settingsSchema: z.unknown().optional(),
  /** Declarative agent types (phase-1b, additive): accepted, not enforced. */
  agents: z
    .array(
      z.object({
        loopEngine: z.string().min(1),
        defaults: z.record(z.string(), z.unknown()),
      }),
    )
    .optional(),
  /** Declarative verification policies (phase-1b, additive): accepted, not enforced. */
  verification: z
    .array(z.object({ id: z.string().min(1), description: z.string().min(1) }))
    .optional(),
})

/**
 * The prefixes only a company module (plan/phase-upgrades-u2.md §4.5, D3) may
 * own: its kernel id `x-<id>` and its tool namespace `x_<id_>`. A core
 * manifest that claims one is refused at `ModuleRegistry.register()`, so a
 * module's tools can never shadow a core tool and the core never squats on a
 * module's names.
 */
export const COMPANY_MODULE_PREFIXES = ['x-', 'x_'] as const

/** True for a module id or tool namespace in the company-module space (`x-…` / `x_…`). */
export function isCompanyModuleName(name: string): boolean {
  return COMPANY_MODULE_PREFIXES.some((prefix) => name.startsWith(prefix))
}

/** JSON Schema (draft 2020-12 via zod v4) for the module manifest — the published contract document. */
export function manifestJsonSchema(): Record<string, unknown> {
  return toJSONSchema(manifestSchema, { io: 'input' }) as Record<string, unknown>
}
