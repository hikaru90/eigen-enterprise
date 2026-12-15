import type { CompanyImportPerson } from '$lib/server/db/kernel.schema'

/**
 * The exported people and who they become here (owner decision 2026-12-15): the admin assigns every
 * exported person to a member of this workspace by hand (members are invited first the normal way).
 * Several exported people may become one member. A member whose email matches is pre-selected, but
 * nothing is assigned until the admin confirms; the import does not run while anyone is unassigned.
 * AI co-workers are not people here: their user rows are company content and keep their ids (run.ts).
 */

export type Member = { id: string; name: string; email: string; role: string }

/** The human user rows of the archive's data/user.jsonl. Pure. */
export function exportedPeople(userRows: readonly Record<string, unknown>[]): CompanyImportPerson[] {
  return userRows
    .filter((r) => (r.kind ?? 'human') === 'human')
    .map((r) => {
      if (typeof r.id !== 'string' || typeof r.email !== 'string') throw new Error('company import: a person in data/user.jsonl has no id or email')
      return { id: r.id, name: typeof r.name === 'string' ? r.name : r.email, email: r.email, role: typeof r.role === 'string' ? r.role : 'member' }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Exported person id → the member with the same email (case-insensitive), for the admin to confirm. Pure. */
export function preselect(people: readonly CompanyImportPerson[], members: readonly Member[]): Record<string, string> {
  const byEmail = new Map(members.map((m) => [m.email.trim().toLowerCase(), m.id]))
  const out: Record<string, string> = {}
  for (const p of people) {
    const m = byEmail.get(p.email.trim().toLowerCase())
    if (m) out[p.id] = m
  }
  return out
}

export type AssignmentCheck = { unassigned: CompanyImportPerson[]; unknownPeople: string[]; unknownMembers: string[] }

/** What stops the import from running: people without a member, and ids that are neither. Pure. */
export function checkAssignments(
  people: readonly CompanyImportPerson[],
  members: readonly Member[],
  assignments: Record<string, string>,
): AssignmentCheck {
  const personIds = new Set(people.map((p) => p.id))
  const memberIds = new Set(members.map((m) => m.id))
  return {
    unassigned: people.filter((p) => !assignments[p.id]),
    unknownPeople: Object.keys(assignments).filter((id) => !personIds.has(id)),
    unknownMembers: [...new Set(Object.values(assignments).filter((id) => !memberIds.has(id)))],
  }
}

export const assignmentsComplete = (c: AssignmentCheck) => !c.unassigned.length && !c.unknownPeople.length && !c.unknownMembers.length
