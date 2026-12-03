import type { RecapDeps, RecapLocale, RecapMember } from './types'
import { randomUUID } from 'node:crypto'
import { moduleSource } from '$lib/kernel/cloudevents'
import { emitKernelEvent } from '$lib/kernel/events'
import type { OfficialModuleContext } from '$lib/module-host/context'
import { dbRecapStore } from './db-store'
import { RECAP_COMPLETED_EVENT, RECAP_MODULE_ID } from './types'
import { createRecapWriter } from './writer'

/**
 * The recap's live deps (imported lazily by official.ts, so loading the module touches no database).
 * Outside a request (the tick) the db handle is the background pool; inside one (a tool call) the
 * request pool. Every read runs through the kernel registry as the member (principal via module
 * recap), inside their row-level-security scope; the one model call runs on the company's AI
 * provider, billed to the member, declared Memory content (never logged).
 */
export async function liveRecapDeps(ctx: OfficialModuleContext): Promise<RecapDeps> {
  const [{ appSql, createScopedDrizzle, withDbUser }, { authDb }, { userPreference }, { user }, { eq }] = await Promise.all([
    import('$lib/server/db'),
    import('$lib/server/db/auth-db'),
    import('$lib/server/db/brain.schema'),
    import('$lib/server/db/auth.schema'),
    import('drizzle-orm'),
  ])
  const store = dbRecapStore(createScopedDrizzle(appSql))

  const members = async (): Promise<RecapMember[]> => {
    const [{ dbMemberStore }, { kernelRolesFor }] = await Promise.all([
      import('$lib/server/members/db-store'),
      import('$lib/server/auth/roles'),
    ])
    const humans = new Set(
      (await authDb.select({ id: user.id }).from(user).where(eq(user.kind, 'human'))).map((r) => r.id),
    )
    return (await dbMemberStore.listMembers())
      .filter((x) => humans.has(x.id))
      .map((x) => ({ id: x.id, name: x.name, roles: kernelRolesFor(x.role) }))
  }

  const write = createRecapWriter({
    complete: async (input) => (await import('$lib/server/llm/llm-client')).llmChatCompletion(input),
  })

  return {
    now: () => new Date(),
    store,
    members,
    // The member's own zone (Settings → Notifications); read outside their RLS scope, like their language.
    memberTimeZone: async (memberId) => {
      const [row] = await authDb
        .select({ timeZone: userPreference.preferredTimezone })
        .from(userPreference)
        .where(eq(userPreference.userId, memberId))
        .limit(1)
      return row?.timeZone ?? null
    },
    locale: async (memberId): Promise<RecapLocale> => (await import('$lib/server/members/language-db')).memberUiLocale(memberId),
    active: (moduleId) => ctx.activations.get(moduleId),
    read: async <T,>(member: RecapMember, tool: string, input: unknown): Promise<T> =>
      withDbUser(member.id, async () =>
        (await ctx.registry.execute(tool, input, {
          principal: { id: member.id, kind: 'human', roles: member.roles, via: 'module', moduleId: RECAP_MODULE_ID },
          requestId: randomUUID(),
        })) as T,
      ),
    write: async (input) => {
      const [{ onCompanyProvider }, { assertOutputScript }] = await Promise.all([
        import('$lib/server/llm/company-provider'),
        import('$lib/server/llm/output-language'),
      ])
      const text = await onCompanyProvider(() => withDbUser(input.memberId, () => write(input)))
      // A letter in a script the language is not written in (and the facts did not contain) is refused.
      return assertOutputScript(text, { language: input.locale, what: 'daily recap', source: JSON.stringify(input.facts) })
    },
    push: async (memberId, payload) => {
      const { pushToPerson } = await import('$lib/server/push/person')
      const out = await pushToPerson(memberId, payload)
      if (out === null) return 'no_device'
      if (out.sent === 0)
        throw new Error(`no device took the recap (${out.failed} failed, ${out.removed} gone): ${out.errors.join('; ')}`)
      return 'sent'
    },
    emit: async (payload) => {
      await emitKernelEvent(ctx.eventSink, { type: RECAP_COMPLETED_EVENT, source: moduleSource(RECAP_MODULE_ID), payload })
    },
  }
}
