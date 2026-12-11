// Contacts as an official module (plan/phase-module-releases.md step 3; on the SDK:
// plan/phase-module-repos.md): built by scripts/module-build into modules-dist/contacts/<version>/
// and loaded by the core's module host at boot. Its pages (/m/email/people) and endpoints
// (/api/contacts) are routes/; they reach the module's context through context.ts, which tools(ctx)
// binds when the host loads the module. Its tables live in its own schema mod_contacts (schema.ts;
// adopted from the company schema by the host). Its approval gate and system seeding are on the
// manifest. It publishes one port, `contacts.vocabulary` (published/ports.ts): the names the core's
// transcription prompt offers.
import { defineOfficialModule, type ContactsVocabulary, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindContactsContext } from './context'
import { contactsManifest } from './manifest'
import { createContactsTools } from './tools'

const live = () => import('./live')

export default defineOfficialModule({
  manifest: contactsManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindContactsContext(ctx)
    return createContactsTools()
  },
  ports: (ctx: OfficialModuleContext): Record<string, unknown> => {
    const vocabulary: ContactsVocabulary = {
      namesFor: async (userId, limit) => (await live()).liveVocabulary(ctx, userId, limit),
    }
    return { 'contacts.vocabulary': vocabulary }
  },
  lifecycle: {
    // A member left: the shares with them, their default for new contacts and their Next up pick go
    // (once the cascade from "user" did the first two; the contract release drops that FK). The
    // contacts they added stay with the company. A failure throws and blocks the removal (SDK).
    memberRemoved: async (ctx: OfficialModuleContext, { memberId }) => {
      await (await live()).liveForgetMember(ctx, memberId)
    },
  },
})
