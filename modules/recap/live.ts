import type { RecapDeps } from './types'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import type { OfficialModuleContext } from '../../contracts/sdk/official'
import { dbRecapStore } from './db-store'
import * as schema from './schema'
import { RECAP_COMPLETED_EVENT, RECAP_MODULE_ID } from './types'
import { createRecapWriter } from './writer'

/**
 * The recap's live deps (imported lazily by official.ts, so loading the module touches no database),
 * all through the SDK context the core's module host injects (plan/phase-module-repos.md R1, R3).
 * Its tables live in its own schema mod_recap (schema.ts), on the module's own connection
 * (ctx.data.db(), the module role; no RLS there, the recap touches only the member's own rows). Every read runs through the kernel registry as the member (principal via module recap),
 * inside their row-level-security scope; the one model call runs on the company's AI provider,
 * billed to the member, declared Memory content (never logged).
 */
export async function liveRecapDeps(ctx: OfficialModuleContext): Promise<RecapDeps> {
  const store = dbRecapStore(drizzle(ctx.data.db(), { schema }))
  const write = createRecapWriter({ complete: (input) => ctx.llm.chat(input) })

  return {
    now: () => new Date(),
    store,
    members: () => ctx.people.members(),
    // The member's own zone (Settings → Notifications); read outside their RLS scope, like their language.
    memberTimeZone: (memberId) => ctx.people.timeZone(memberId),
    locale: (memberId) => ctx.people.uiLocale(memberId),
    active: (moduleId) => ctx.activations.get(moduleId),
    read: async <T,>(member: { id: string; roles: string[] }, tool: string, input: unknown): Promise<T> =>
      ctx.people.asPerson(member.id, async () =>
        (await ctx.registry.execute(tool, input, {
          principal: { id: member.id, kind: 'human', roles: member.roles, via: 'module', moduleId: RECAP_MODULE_ID },
          requestId: randomUUID(),
        })) as T,
      ),
    write: async (input) => {
      const text = await ctx.llm.onCompanyProvider(() => ctx.people.asPerson(input.memberId, () => write(input)))
      // A letter in a script the language is not written in (and the facts did not contain) is refused.
      return ctx.llm.assertOutputScript(text, { language: input.locale, what: 'daily recap', source: JSON.stringify(input.facts) })
    },
    push: async (memberId, payload) => {
      const out = await ctx.push.toPerson(memberId, payload)
      if (out === null) return 'no_device'
      if (out.sent === 0)
        throw new Error(`no device took the recap (${out.failed} failed, ${out.removed} gone): ${out.errors.join('; ')}`)
      return 'sent'
    },
    emit: async (payload) => {
      await ctx.events.emit(RECAP_COMPLETED_EVENT, payload)
    },
  }
}
