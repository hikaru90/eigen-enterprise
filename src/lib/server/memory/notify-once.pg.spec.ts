import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'

/** "Notifies once" where the database decides it: the check-in push slot and a sent event reminder. Skipped without DATABASE_URL. */

const { held } = vi.hoisted(() => ({ held: { db: null as unknown } }))
vi.mock('$lib/server/db', () => ({ getDb: () => held.db }))
vi.mock('$lib/server/memory/user-timezone', () => ({
  getUserEventNotificationPrefs: async () => ({ preferredTimezone: 'UTC', eventNotificationsEnabled: true, eventReminderLeadMinutes: 10 }),
}))

import { claimGroundingPush, clearPendingCheckIn } from '$lib/server/grounding/push-throttle'
import { syncReminderScheduleForEvent } from './event-reminder-schedule'

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('notifies once (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  let userId: string

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 4, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
    held.db = db
  })
  beforeEach(async () => {
    userId = `pg-once-${randomUUID()}`
    await sql`insert into "user" (id, name, email) values (${userId}, 'Once', ${`${userId}@example.test`})`
    return async () => {
      await sql`delete from thought where user_id = ${userId}`
      await sql`delete from "user" where id = ${userId}`
    }
  })
  afterAll(async () => {
    await sql.end()
  })

  it('a check-in push: one of several at once, none while unanswered, the next after a week', async () => {
    const question = { kind: 'grounding' as const, facetKey: 'work' as const, question: 'Where do you work?' }
    const day = (n: number) => new Date(Date.UTC(2026, 11, n))
    const got = await Promise.all([1, 2, 3, 4].map(() => claimGroundingPush(userId, question, day(1))))
    expect(got.filter(Boolean)).toHaveLength(1)
    expect(await claimGroundingPush(userId, question, day(30))).toBe(false)
    await clearPendingCheckIn(userId)
    expect(await claimGroundingPush(userId, question, day(3))).toBe(false)
    expect(await claimGroundingPush(userId, question, day(8))).toBe(true)
  })

  it('a sent event reminder stays sent on a re-sync, and is armed again when the event moves later', async () => {
    const eventId = randomUUID()
    const startAt = new Date(Date.now() + 5 * 60_000)
    const thoughtId = randomUUID()
    await sql`insert into ontology_entity_kind (user_id, key, name, definition, kind_type) values (${userId}, 'task', 'Task', 'Task', 'thought_category')`
    await sql`insert into thought (id, user_id, raw_text, normalized_text, category) values (${thoughtId}, ${userId}, 'Call', 'Call', 'task')`
    await sql`
      insert into temporal_event (id, user_id, thought_id, kind, active_period, time_precision, timezone, confidence, semantic_summary, start_at)
      values (${eventId}, ${userId}, ${thoughtId}, 'reminder', tsrange(null, null), 'minute', 'UTC', 1, 'Call', ${startAt.toISOString()})`
    const sync = (at: Date | null) => syncReminderScheduleForEvent({ userId, temporalEventId: eventId, kind: 'reminder', startAt: at, lifecycleStatus: 'open' })
    const status = async () => (await db.select().from(schema.eventReminderSchedule).where(eq(schema.eventReminderSchedule.temporalEventId, eventId))).map((r) => r.status)
    await sync(startAt)
    expect(await status()).toEqual(['pending'])
    await db.update(schema.eventReminderSchedule).set({ status: 'sent', sentAt: new Date() }).where(eq(schema.eventReminderSchedule.temporalEventId, eventId))
    await sync(startAt)
    expect(await status()).toEqual(['sent'])
    await sync(null)
    expect(await status()).toEqual(['sent'])
    await sync(new Date(Date.now() + 86_400_000))
    expect(await status()).toEqual(['pending'])
  })
})
