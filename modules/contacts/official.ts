// Contacts as an official module (plan/phase-module-releases.md step 3): built by scripts/module-build
// into modules-dist/contacts/<version>/ and loaded by the core's module host at boot. Its pages
// (/m/email/people) and endpoints (/api/contacts) are routes/; its tables stay in the core's schema
// (src/lib/server/db/contacts.schema.ts). Its approval gate and system seeding are on the manifest.
import { contactsManifest } from './manifest'
import { createContactsTools } from './tools'

export default { manifest: contactsManifest, tools: () => createContactsTools() }
