import { eq } from 'drizzle-orm'
import { getDb } from '$lib/server/db'
import { userPreference } from '$lib/server/db/schema'
import { BOARD_ORDER_MAX, KANBAN_COLUMNS, type BoardOrder, type KanbanColumn } from '$lib/memory/projects-board'

/** The person's own Projects board order (drizzle/0298); no preference row yet = the board's order. */
export async function getBoardOrder(userId: string): Promise<BoardOrder> {
  const [row] = await getDb()
    .select({ order: userPreference.projectsBoardOrder })
    .from(userPreference)
    .where(eq(userPreference.userId, userId))
    .limit(1)
  if (!row) return {}
  const out: BoardOrder = {}
  for (const c of KANBAN_COLUMNS) {
    const ids = row.order[c]
    if (ids === undefined) continue
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      throw new Error(`user_preference.projects_board_order.${c} for ${userId} is not a list of ids`)
    }
    out[c] = ids
  }
  return out
}

/** Arrange one column of the person's board: these ids first, in this order (their view only). */
export async function setBoardColumnOrder(userId: string, column: KanbanColumn, ids: string[]): Promise<BoardOrder> {
  const next: BoardOrder = { ...(await getBoardOrder(userId)), [column]: [...new Set(ids)].slice(0, BOARD_ORDER_MAX) }
  await getDb()
    .insert(userPreference)
    .values({ userId, projectsBoardOrder: next })
    .onConflictDoUpdate({ target: userPreference.userId, set: { projectsBoardOrder: next, updatedAt: new Date() } })
  return next
}
