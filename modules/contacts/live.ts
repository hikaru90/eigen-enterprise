import type { OfficialModuleContext } from 'eigen-sdk/official'
import type { ContactMailPort, ContactsDeps } from './service'
import type { Directory } from './store'
import { drizzle } from 'drizzle-orm/postgres-js'
import { auditOf, authOf, directoryOf, mailOf, timeOf } from 'eigen-sdk/official'
import { contactsContext } from './context'
import { contactVocabulary, dbContactsStore, dbNextUpCache, forgetContactsMember, type ContactsDb } from './db-store'
import * as schema from './schema'
import { dayIn, HISTORY_MAIL_LIMIT } from './types'

/**
 * Live wiring, all through the SDK context the core's module host injects (plan/phase-module-repos.md
 * R1, R3): the tables on the module's own connection (ctx.data.db(), schema mod_contacts; no RLS, the
 * service decides who sees what), company roles from core auth, member names and groups from the
 * directory, audit events with their principal, a person's mail through the core's mail service
 * (Email decides access). Imported lazily, so loading the module touches no database.
 */

const db = (ctx: OfficialModuleContext): ContactsDb => drizzle(ctx.data.db(), { schema })

function directory(ctx: OfficialModuleContext): Directory {
  const dir = directoryOf(ctx)
  return {
    names: () => dir.memberNames(),
    formerNames: () => dir.formerMemberNames(),
    formerLabel: () => dir.formerMemberLabel(),
    groups: () => dir.groups(),
  }
}

export function contactsDeps(ctx: OfficialModuleContext = contactsContext()): Promise<ContactsDeps> {
  const dir = directory(ctx)
  const audit = auditOf(ctx)
  return Promise.resolve({
    store: dbContactsStore(db(ctx), async (userId) =>
      (await dir.groups()).filter((g) => g.memberIds.includes(userId)).map((g) => g.id),
    ),
    directory: dir,
    roleOf: (userId) => authOf(ctx).roleOf(userId),
    audit: ({ type, principalId, payload }) => audit.emit({ type, principalId, payload }),
  })
}

/** The "Next up" cache on the module's own connection. */
export function liveNextUpCache(ctx: OfficialModuleContext = contactsContext()) {
  return dbNextUpCache(db(ctx))
}

/** Mail in a contact's history: the core's mail service decides what this person reads (Email's rules). */
export function liveContactMail(ctx: OfficialModuleContext = contactsContext()): ContactMailPort {
  return (userId, addresses) => mailOf(ctx).mailWith(userId, addresses, HISTORY_MAIL_LIMIT)
}

/** The port contacts.vocabulary (published/ports.ts). */
export function liveVocabulary(ctx: OfficialModuleContext, userId: string, limit: number) {
  return contactVocabulary(db(ctx), userId, limit)
}

/** lifecycle.memberRemoved: what contacts keeps of a member who left. */
export function liveForgetMember(ctx: OfficialModuleContext, memberId: string): Promise<void> {
  return forgetContactsMember(db(ctx), memberId)
}

/** Where this person lives: their preferred timezone (else the company's anchor zone), as Memory's agenda uses it. */
export async function timeZoneFor(userId: string, ctx: OfficialModuleContext = contactsContext()): Promise<string> {
  return timeOf(ctx).zoneOf(userId)
}

/** Today (`YYYY-MM-DD`) where this person lives. */
export async function todayFor(userId: string, at: Date = new Date(), ctx: OfficialModuleContext = contactsContext()): Promise<string> {
  return dayIn(await timeZoneFor(userId, ctx), at)
}
