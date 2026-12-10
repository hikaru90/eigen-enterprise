import { eq, sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'

export class RoadmapOwnerMissingError extends Error {
  constructor() {
    super("The roadmap lives in the company owner's Memory, and this company has no owner yet.")
  }
}

/**
 * The Roadmap system project's id in this user's Memory, created (and, for
 * the company owner, the legacy extension_roadmap_items rows adopted) by the
 * idempotent roadmap_ensure_project() from drizzle/0120.
 */
export async function ensureRoadmapProject(db: AppDatabase, userId: string): Promise<string> {
  const rows = rowsFromDbExecute<{ id: string | null }>(
    await db.execute(sql`select roadmap_ensure_project(${userId}) as id`),
  )
  const id = rows[0]?.id
  if (!id) throw new Error(`roadmap_ensure_project returned no project for ${userId}`)
  return id
}

/** The company owner's user id (exactly one: unique index on user.role). Throws loud when there is none. */
export async function roadmapOwnerId(): Promise<string> {
  const { authDb } = await import('$lib/server/db/auth-db')
  const { user } = await import('$lib/server/db/auth.schema')
  const [row] = await authDb.select({ id: user.id }).from(user).where(eq(user.role, 'owner')).limit(1)
  if (!row) throw new RoadmapOwnerMissingError()
  return row.id
}

/**
 * The company Roadmap's project id: ensured in the owner's Memory on a
 * connection scoped (RLS) to the owner. Core, so every module (the
 * orchestrator's roadmap board, memory's company projects) shares one path.
 */
export async function ensureCompanyRoadmapProject(): Promise<string> {
  const userId = await roadmapOwnerId()
  const { withDbUser } = await import('$lib/server/db')
  return withDbUser(userId, (db) => ensureRoadmapProject(db, userId))
}
