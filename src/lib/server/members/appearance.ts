import { eq } from 'drizzle-orm'
import { authDb } from '$lib/server/db/auth-db'
import { userAppearance } from '$lib/server/db/auth.schema'
import type { ThemePreference } from '$lib/theme/theme'

/**
 * A person's own appearance (wish 95027aca): light / dark / system, kept with
 * the account so the co-worker can set it and it follows the person to every
 * device. null = never chosen; the device keeps its own choice.
 */
export type AppearanceDeps = {
  get(userId: string): Promise<ThemePreference | null>
  set(userId: string, theme: ThemePreference): Promise<void>
}

export const dbAppearance: AppearanceDeps = {
  async get(userId) {
    const [row] = await authDb
      .select({ theme: userAppearance.theme })
      .from(userAppearance)
      .where(eq(userAppearance.userId, userId))
      .limit(1)
    return row?.theme ?? null
  },
  async set(userId, theme) {
    await authDb
      .insert(userAppearance)
      .values({ userId, theme })
      .onConflictDoUpdate({ target: userAppearance.userId, set: { theme, updatedAt: new Date() } })
  },
}
