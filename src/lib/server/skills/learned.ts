import { and, eq, ne, or, sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { skill, skillVersion } from '$lib/server/db/skill.schema'
import type { CoworkerLearnedSkill, CoworkerLearnedSkills, CoworkerLearnedText, CoworkerProcedureToAdopt } from '../../../../contracts/sdk/official/agent-runtime'
import { asViewer, changed } from './store'

/**
 * What the AI co-workers learned, in the same list as every other skill (ctx.agentRuntime.learnedSkills).
 * The co-workers module decides what is worth keeping and writes it; here is where it is kept and who
 * works by it: the co-workers at once, everybody's assistant once an admin has read it and switched it on.
 * A co-worker never touches a text a person wrote or restored, nor one that is switched off; row security
 * (migration 0317) holds the same. A better text from a co-worker is unread again.
 */

const isCoworker = (id: string) => sql`exists (select 1 from "user" u where u.id = ${id} and u.kind = 'coworker')`
const learnedOnes = and(eq(skill.learned, true), eq(skill.audience, 'company'))
const unread = { learned: true, audience: 'company', enabled: false, review: true, coworkersOnly: true, writtenBy: 'coworker' } as const
const textOf = ({ name, whenToUse, instructions }: CoworkerLearnedText) => ({ name, whenToUse, instructions })

export const liveLearnedSkills: CoworkerLearnedSkills = {
  list: (coworkerId) =>
    asViewer(coworkerId, async (db) => {
      const rows = await db.select().from(skill).where(learnedOnes).orderBy(sql`${skill.updatedAt} desc`)
      return rows.map(
        (r): CoworkerLearnedSkill => ({ id: r.id, version: r.version, ...textOf(r), mayImprove: r.writtenBy !== 'person' && (r.enabled || r.coworkersOnly) }),
      )
    }),

  add: (coworkerId, text) =>
    asViewer(coworkerId, async (db) => {
      const [made] = await db.insert(skill).values({ ...textOf(text), ...unread, userId: coworkerId }).returning({ id: skill.id })
      return made!.id
    }),

  improve: (coworkerId, id, version, text) =>
    changed(
      coworkerId,
      id,
      { ...textOf(text), ...unread },
      and(learnedOnes, ne(skill.writtenBy, 'person'), or(eq(skill.enabled, true), eq(skill.coworkersOnly, true)), isCoworker(coworkerId)),
      version,
    ),

  adopt: async (procedures) => {
    if (procedures.length === 0) return
    const [{ withDbUser }, { authDb }, { user }] = await Promise.all([import('$lib/server/db'), import('$lib/server/db/auth-db'), import('$lib/server/db/auth.schema')])
    const [owner] = await authDb.select({ id: user.id }).from(user).where(eq(user.role, 'owner')).limit(1)
    if (!owner) throw new Error('learned skills: this company has no owner to keep them')
    // As the owner, whose rows these become: added as their own, then given to the company.
    await withDbUser(owner.id, async (db) => {
      for (const p of procedures) await adoptOne(db, owner.id, p)
    })
  },
}

/** One procedure with its versions, under its old id; one that is here already stays as it is. */
export async function adoptOne(db: AppDatabase, ownerId: string, p: CoworkerProcedureToAdopt): Promise<void> {
  const versions = [...p.versions].sort((a, b) => a.number - b.number)
  const current = versions.at(-1)
  if (!current) return
  const writer = (v: { byPerson: boolean }) => (v.byPerson ? 'person' : 'coworker') as 'person' | 'coworker'
  const [made] = await db
    .insert(skill)
    .values({ id: p.id, userId: ownerId, ...textOf(current), learned: true, version: current.number, writtenBy: writer(current), review: !current.byPerson, createdAt: versions[0]!.createdAt, updatedAt: current.createdAt })
    .onConflictDoNothing()
    .returning({ id: skill.id })
  if (!made) return
  if (versions.length > 1) {
    await db.insert(skillVersion).values(
      versions.slice(0, -1).map((v, i) => ({ skillId: p.id, number: v.number, ...textOf(v), writtenBy: writer(v), audience: 'company' as const, replacedAt: versions[i + 1]!.createdAt })),
    )
  }
  // An admin's own words are read already: everybody works by them.
  await db
    .update(skill)
    .set({ audience: 'company', enabled: p.enabled && current.byPerson, coworkersOnly: p.enabled && !current.byPerson })
    .where(eq(skill.id, p.id))
}
