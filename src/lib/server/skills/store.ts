import { and, desc, eq, getTableColumns, ne, or, sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { skill, skillVersion } from '$lib/server/db/skill.schema'
import type { SkillAudience, SkillFile, SkillWriter } from '$lib/skills/skill'

/**
 * The skills in Postgres. Every method acts as `viewerId`, in their own row-security session, and the
 * queries hold the same rules as the policies (migration 0316): an author changes their own until it is the
 * company's; the owner and admins change the company's and decide on the suggested ones. What the AI
 * co-workers write here is in learned.ts. A changed text keeps the one before it (skill_version).
 */

export type SkillText = {
  name: string
  whenToUse: string
  instructions: string
  files: SkillFile[]
}
export type SkillState = { enabled: boolean; review: boolean }
export type NewSkill = SkillText & SkillState & { alwaysUse: boolean; sourceUrl: string | null; license: string | null; writtenBy: SkillWriter }
export type SkillChange = Partial<NewSkill & { coworkersOnly: boolean }>

/** A skill without its text: what lists and the per-turn choice read. */
export type SkillHead = {
  id: string
  userId: string
  name: string
  whenToUse: string
  sourceUrl: string | null
  license: string | null
  audience: SkillAudience
  enabled: boolean
  review: boolean
  alwaysUse: boolean
  learned: boolean
  coworkersOnly: boolean
  version: number
  writtenBy: SkillWriter
  createdAt: Date
  updatedAt: Date
}
export type SkillRow = SkillHead & Pick<SkillText, 'instructions' | 'files'>

/** An earlier text of a skill. */
export type SkillVersionRow = SkillText & { number: number; writtenBy: SkillWriter; replacedAt: Date }

export type SkillStore = {
  /** Every skill they may read, by name. */
  list(viewerId: string): Promise<SkillHead[]>
  get(viewerId: string, id: string): Promise<SkillRow | null>
  /** Its earlier texts this viewer may read, the newest first. */
  versions(viewerId: string, id: string): Promise<SkillVersionRow[]>
  /** Adds one of their own (private). */
  create(viewerId: string, row: NewSkill): Promise<string>
  /** change, setAudience, remove: false when there is none they may change. */
  change(viewerId: string, id: string, change: SkillChange): Promise<boolean>
  setAudience(viewerId: string, id: string, audience: SkillAudience): Promise<boolean>
  remove(viewerId: string, id: string): Promise<boolean>
}

/** Runs in the viewer's own row-security session: the surrounding one when it is theirs, else a new one. */
export async function asViewer<T>(viewerId: string, run: (db: AppDatabase) => Promise<T>): Promise<T> {
  const [{ tenantUserAsyncLocal }, { appDbAsyncLocal, withDbUser }] = await Promise.all([
    import('$lib/server/db/tenant-context'),
    import('$lib/server/db'),
  ])
  const scoped = appDbAsyncLocal.getStore()
  if (scoped && tenantUserAsyncLocal.getStore() === viewerId) return run(scoped)
  return withDbUser(viewerId, run)
}

const isAdmin = (viewerId: string) => sql`exists (select 1 from "user" u where u.id = ${viewerId} and u.role in ('owner', 'admin'))`
const own = (viewerId: string) => and(eq(skill.userId, viewerId), ne(skill.audience, 'company'))
const mayRead = (viewerId: string) => or(eq(skill.userId, viewerId), eq(skill.audience, 'company'), and(eq(skill.audience, 'proposed'), isAdmin(viewerId)))
const mayChange = (viewerId: string) => or(own(viewerId), and(ne(skill.audience, 'private'), isAdmin(viewerId)))
const mayRemove = (viewerId: string) => or(own(viewerId), and(eq(skill.audience, 'company'), isAdmin(viewerId)))

const { instructions: _instructions, files: _files, ...head } = getTableColumns(skill)

const TEXT = ['name', 'whenToUse', 'instructions', 'files'] as const

/**
 * Changes the skill `id` when `allowed` holds; a new text keeps the one before it as an earlier version.
 * `after`: only while that version is still the current one.
 */
export async function changed(viewerId: string, id: string, set: Partial<typeof skill.$inferInsert>, allowed: SQL | undefined, after?: number): Promise<boolean> {
  return asViewer(viewerId, async (db) => {
    const [before] = await db.select().from(skill).where(and(eq(skill.id, id), allowed)).for('update')
    if (!before || (after !== undefined && before.version !== after)) return false
    const newText = TEXT.some((k) => set[k] !== undefined && JSON.stringify(set[k]) !== JSON.stringify(before[k]))
    const now = new Date()
    if (newText) {
      const { name, whenToUse, instructions, files, writtenBy, audience, version: number } = before
      await db.insert(skillVersion).values({ skillId: id, number, name, whenToUse, instructions, files, writtenBy, audience, replacedAt: now })
    }
    await db.update(skill).set({ ...set, ...(newText ? { version: before.version + 1 } : {}), updatedAt: now }).where(and(eq(skill.id, id), allowed))
    return true
  })
}

export const liveSkillStore: SkillStore = {
  list: (viewerId) => asViewer(viewerId, (db) => db.select(head).from(skill).where(mayRead(viewerId)).orderBy(sql`lower(${skill.name})`, skill.id)),
  get: (viewerId, id) =>
    asViewer(viewerId, async (db) => (await db.select().from(skill).where(and(eq(skill.id, id), mayRead(viewerId))))[0] ?? null),
  versions: (viewerId, id) =>
    asViewer(viewerId, async (db) => {
      const { skillId: _skillId, audience: _audience, ...columns } = getTableColumns(skillVersion)
      const readable = or(eq(skill.userId, viewerId), eq(skillVersion.audience, 'company'), and(eq(skillVersion.audience, 'proposed'), isAdmin(viewerId)))
      return db
        .select(columns)
        .from(skillVersion)
        .innerJoin(skill, eq(skill.id, skillVersion.skillId))
        .where(and(eq(skillVersion.skillId, id), mayRead(viewerId), readable))
        .orderBy(desc(skillVersion.number))
    }),
  create: (viewerId, row) =>
    asViewer(viewerId, async (db) => {
      const [made] = await db.insert(skill).values({ ...row, userId: viewerId }).returning({ id: skill.id })
      return made!.id
    }),
  change: (viewerId, id, change) => changed(viewerId, id, change, mayChange(viewerId)),
  setAudience: async (viewerId, id, audience) => {
    const row = await liveSkillStore.get(viewerId, id)
    if (!row) return false
    if (audience !== 'private' || row.userId === viewerId) {
      // An admin takes their own back from the company in one step; the policy asks for admin rights there.
      return changed(viewerId, id, { audience }, mayChange(viewerId))
    }
    // Back to somebody else as their own: an admin may not see it afterwards, so its author's session does the last step.
    if (!(await changed(viewerId, id, { audience: 'proposed' }, and(ne(skill.audience, 'private'), isAdmin(viewerId))))) return false
    return changed(row.userId, id, { audience }, own(row.userId))
  },
  remove: (viewerId, id) =>
    asViewer(viewerId, async (db) => {
      const rows = await db.delete(skill).where(and(eq(skill.id, id), mayRemove(viewerId))).returning({ id: skill.id })
      return rows.length > 0
    }),
}

/**
 * Before a member's account is deleted: what they wrote for the whole company stays, under the owner
 * (their own skills go with the account). `tx` runs as the session role, over everyone's rows.
 */
export async function companySkillsToOwner(tx: Pick<AppDatabase, 'update' | 'delete'>, leavingId: string): Promise<void> {
  // Texts from before they shared it were theirs alone.
  await tx.delete(skillVersion).where(and(ne(skillVersion.audience, 'company'), sql`${skillVersion.skillId} in (select s.id from skill s where s.user_id = ${leavingId})`))
  await tx
    .update(skill)
    .set({ userId: sql`(select u.id from "user" u where u.role = 'owner' limit 1)` })
    .where(and(eq(skill.userId, leavingId), eq(skill.audience, 'company')))
}
