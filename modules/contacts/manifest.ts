import type { OfficialModuleManifestFull } from 'eigen-sdk/official'

export const CONTACTS_MODULE_ID = 'contacts'

export const CONTACTS_TOOL_NAMES = [
  'contacts.list',
  'contacts.get',
  'contacts.follow_ups',
  'contacts.pipeline',
  'contacts.create',
  'contacts.update',
  'contacts.delete',
  'contacts.set_shared',
  'contacts.share_many',
  'contacts.import',
  'contacts.set_my_default_visibility',
  'contacts.set_company_default_visibility',
  'contacts.log_contact',
] as const

/** The agent's writes wait on the company's approval mode (the manifest's approvalGated). */
export const CONTACTS_WRITE_TOOLS = [
  'contacts.create',
  'contacts.update',
  'contacts.log_contact',
  'contacts.delete',
  'contacts.set_shared',
  'contacts.share_many',
  'contacts.import',
  'contacts.set_my_default_visibility',
  'contacts.set_company_default_visibility',
] as const

/**
 * Contacts (plan/contribute-round-3.md W1): the people the company knows —
 * name, organisation, how to reach them, where you met, why they matter
 * (tags: partner, customer, funder, investor, production, your own) and when
 * to follow up. Private to whoever adds a contact (plus the owner and admins)
 * until they share it with the company. Not Email's audience lists. A system
 * module (self-seeded active: `system`); the people's surface is /m/email/people, the
 * agent's is these tools. An official module (plan/phase-module-releases.md step 3): the core
 * loads it from its bundle (official.ts), so its gate and seeding are data here.
 */
export const contactsManifest: OfficialModuleManifestFull = {
  id: CONTACTS_MODULE_ID,
  name: 'Contacts',
  version: '1.0.0',
  description:
    'The people you know: how to reach them, where you met, why they matter, and who to follow up with next.',
  tools: [...CONTACTS_TOOL_NAMES],
  approvalGated: [...CONTACTS_WRITE_TOOLS],
  system: true,
  permissions: { roles: ['admin', 'agent'] },
}
