import { and, eq, getTableColumns, ne, or, sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { skill } from '$lib/server/db/skill.schema'
import type { SkillAudience, SkillFile } from '$lib/skills/skill'

/**
 * The skills in Postgres. Every method acts as `viewerId`, in their own row-security session, and the
 * queries hold the same rules as the policies (migration 0316): an author changes their own until it is the
 * company's; the owner and admins change the company's and decide on the suggested ones.
 */

export type SkillText = {
  name: string
  whenToUse: string
  instructions: string
  files: SkillFile[]
}
export type SkillState = { enabled: boolean; review: boolean }
export type NewSkill = SkillText & SkillState & { alwaysUse: boolean; sourceUrl: string | null; license: string | null }
export type SkillChange = Partial<NewSkill>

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
  createdAt: Date
  updatedAt: Date
}
export type SkillRow = SkillHead & Pick<SkillText, 'instructions' | 'files'>

export type SkillStore = {
  /** Every skill they may read, by name. */
  list(viewerId: string): Promise<SkillHead[]>
  get(viewerId: string, id: string): Promise<SkillRow | null>
  /** Adds one of their own (private). */
  create(viewerId: string, row: NewSkill): Promise<string>
  /** change, setAudience, remove: false when there is none they may change. */
  change(viewerId: string, id: string, change: SkillChange): Promise<boolean>
  setAudience(viewerId: string, id: string, audience: SkillAudience): Promise<boolean>
  remove(viewerId: string, id: string): Promise<boolean>
}

/** Runs in the viewer's own row-security session: the surrounding one when it is theirs, else a new one. */
async function asViewer<T>(viewerId: string, run: (db: AppDatabase) => Promise<T>): Promise<T> {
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

async function changed(viewerId: string, id: string, set: Partial<typeof skill.$inferInsert>, allowed: SQL | undefined): Promise<boolean> {
  const rows = await asViewer(viewerId, (db) =>
    db.update(skill).set({ ...set, updatedAt: new Date() }).where(and(eq(skill.id, id), allowed)).returning({ id: skill.id }),
  )
  return rows.length > 0
}

export const liveSkillStore: SkillStore = {
  list: (viewerId) => asViewer(viewerId, (db) => db.select(head).from(skill).where(mayRead(viewerId)).orderBy(sql`lower(${skill.name})`, skill.id)),
  get: (viewerId, id) =>
    asViewer(viewerId, async (db) => (await db.select().from(skill).where(and(eq(skill.id, id), mayRead(viewerId))))[0] ?? null),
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
export async function companySkillsToOwner(tx: Pick<AppDatabase, 'update'>, leavingId: string): Promise<void> {
  await tx
    .update(skill)
    .set({ userId: sql`(select u.id from "user" u where u.role = 'owner' limit 1)` })
    .where(and(eq(skill.userId, leavingId), eq(skill.audience, 'company')))
}
