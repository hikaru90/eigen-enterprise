import type postgres from 'postgres'
import type * as Sdk from '../../../contracts/sdk/official'
import { bindOfficialHost } from '../../../contracts/sdk/official/host'
import { moduleSource } from '$lib/kernel/cloudevents'
import { KernelError, type KernelErrorCode } from '$lib/kernel/errors'
import type { CoreEventType } from '$lib/kernel/event-catalog'
import { emitKernelEvent } from '$lib/kernel/events'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolContext, ToolDescriptor, ToolPrincipal } from '$lib/kernel/types'
import type { Locale } from '$lib/paraglide/runtime'
import { assertOutputScript } from '$lib/server/llm/output-language'
import type { OfficialToolContext } from './context'
import { officialHubServices } from './hub-services'

/**
 * The core side of the official-module SDK (contracts/sdk/official, plan/phase-module-repos.md R3):
 * the host binding (tool errors are the kernel's KernelError) and the per-module services of the
 * context (events stamped with the module's source, data, people, llm, push). Every server service
 * is imported when first called, so loading a module touches no database, and a process without
 * one (the CLI from source, specs) fails at the call, loudly.
 */

/** Installs the SDK host: `toolError` in any official module throws the kernel's own KernelError. */
export function bindCoreOfficialHost(): void {
  bindOfficialHost({
    toolError: (code, message, details) => new KernelError(code as KernelErrorCode, message, details),
  })
}

/** The SDK part of one module's context. `db` is the module's own connection (throws where there is none). */
export type OfficialSdkServices = Pick<Sdk.OfficialModuleContext, 'moduleId' | 'events' | 'data' | 'people' | 'llm' | 'push'> & {
  /** The makers' hub modules' services (contracts/sdk/official/hub.ts, read with hubServices(ctx)). */
  hub: Sdk.HubServices
}

export function officialSdkServices(
  moduleId: string,
  kernel: Pick<OfficialToolContext, 'eventSink'>,
  db: () => postgres.Sql,
): OfficialSdkServices {
  return {
    moduleId,
    events: {
      emit: async (type, payload) => {
        // emitKernelEvent refuses a type outside the core event catalog.
        await emitKernelEvent(kernel.eventSink, { type: type as CoreEventType, source: moduleSource(moduleId), payload })
      },
    },
    data: {
      db,
      // The app's pooled handle (the background pool outside a request, the request's inside one).
      companyTables: async () => (await import('$lib/server/db')).appSql,
    },
    people: {
      members: async () => {
        const [{ authDb }, { user }, { eq }, { dbMemberStore }, { kernelRolesFor }] = await Promise.all([
          import('$lib/server/db/auth-db'),
          import('$lib/server/db/auth.schema'),
          import('drizzle-orm'),
          import('$lib/server/members/db-store'),
          import('$lib/server/auth/roles'),
        ])
        const humans = new Set(
          (await authDb.select({ id: user.id }).from(user).where(eq(user.kind, 'human'))).map((r) => r.id),
        )
        return (await dbMemberStore.listMembers())
          .filter((x) => humans.has(x.id))
          .map((x) => ({ id: x.id, name: x.name, roles: kernelRolesFor(x.role) }))
      },
      timeZone: async (personId) => {
        const [{ authDb }, { userPreference }, { eq }] = await Promise.all([
          import('$lib/server/db/auth-db'),
          import('$lib/server/db/brain.schema'),
          import('drizzle-orm'),
        ])
        const [row] = await authDb
          .select({ timeZone: userPreference.preferredTimezone })
          .from(userPreference)
          .where(eq(userPreference.userId, personId))
          .limit(1)
        return row?.timeZone ?? null
      },
      uiLocale: async (personId) => (await import('$lib/server/members/language-db')).memberUiLocale(personId),
      asPerson: async (personId, fn) => (await import('$lib/server/db')).withDbUser(personId, () => fn()),
    },
    llm: {
      chat: async (input) =>
        (await import('$lib/server/llm/llm-client')).llmChatCompletion(
          input as Parameters<typeof import('$lib/server/llm/llm-client').llmChatCompletion>[0],
        ),
      onCompanyProvider: async (fn) => (await import('$lib/server/llm/company-provider')).onCompanyProvider(fn),
      assertOutputScript: (text, opts) => assertOutputScript(text, opts),
    },
    push: {
      toPerson: async (personId, payload) => (await import('$lib/server/push/person')).pushToPerson(personId, payload),
    },
    hub: officialHubServices(moduleId),
  }
}

// ── compile-time conformance: the host accepts exactly what the SDK describes ──────────────────
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T
export type _SdkConformance = [
  Assert<Equal<Sdk.Locale, Locale>>,
  Assert<Sdk.ToolDescriptor extends ToolDescriptor ? true : false>,
  Assert<Sdk.ToolPrincipal extends ToolPrincipal ? true : false>,
  Assert<ToolContext extends Sdk.ToolContext ? true : false>,
  Assert<Sdk.OfficialModuleManifest extends ModuleManifest ? true : false>,
  Assert<Sdk.ToolErrorCode extends KernelErrorCode ? true : false>,
]
