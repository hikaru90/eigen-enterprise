import type { ModuleNoticeDeps } from './module-notices'
import type { ModuleNoticeInput, NotifyResult } from '../../../../contracts/sdk/official/notifications'
import { and, eq, gte } from 'drizzle-orm'
import { moduleNotices } from '$lib/server/db/module-notices.schema'
import { moduleNoticeItems, notifyFromModule } from './module-notices'

/** The Postgres store of module notices (migration 0288), over the app pool. */
async function liveDeps(): Promise<ModuleNoticeDeps> {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  const db = createScopedDrizzle(appSql)
  return {
    store: {
      async add(row) {
        const out = await db.insert(moduleNotices).values(row).onConflictDoNothing().returning({ key: moduleNotices.key })
        return out.length > 0
      },
      async listFor(userId, since) {
        return db
          .select()
          .from(moduleNotices)
          .where(and(eq(moduleNotices.userId, userId), gte(moduleNotices.createdAt, since)))
      },
    },
    async push(userId, payload) {
      const { pushToPerson } = await import('$lib/server/push/person')
      await pushToPerson(userId, payload)
    },
  }
}

export async function liveNotifyFromModule(moduleId: string, personId: string, input: ModuleNoticeInput): Promise<NotifyResult> {
  return notifyFromModule(await liveDeps(), moduleId, personId, input)
}

export async function liveModuleNoticeItems(userId: string) {
  return moduleNoticeItems(await liveDeps(), userId)
}
