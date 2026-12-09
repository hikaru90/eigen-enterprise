import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'

/** Project focus + a member's next actions against Postgres. Skipped without DATABASE_URL. */

const { held } = vi.hoisted(() => ({ held: { db: null as unknown } }))
vi.mock('$lib/server/db', () => ({ getDb: () => held.db }))

import { memberNextActions, setProjectFocus } from './project-focus'

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('project focus (Postgres)', () => {
  let sql: postgres.Sql
  let alice: string
  let bob: string

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 4, onnotice: () => {} })
    held.db = drizzle(sql, { schema }) as unknown as AppDatabase
  })
  beforeEach(async () => {
    alice = `pg-focus-a-${randomUUID()}`
    bob = `pg-focus-b-${randomUUID()}`
    for (const id of [alice, bob]) {
      await sql`insert into "user" (id, name, email) values (${id}, ${id}, ${`${id}@example.test`})`
      await sql`insert into ontology_entity_kind (user_id, key, name, definition, kind_type) values (${id}, 'task', 'Task', 'Task', 'thought_category')`
    }
    return async () => {
      await sql`delete from assigned_tasks where assignee_id in (${alice}, ${bob})`
      for (const id of [alice, bob]) {
        await sql`delete from thought where user_id = ${id}`
        await sql`delete from "user" where id = ${id}`
      }
    }
  })
  afterAll(async () => {
    await sql.end()
  })

  async function project(userId: string, label: string, status = 'active', visibility = 'company') {
    const id = randomUUID()
    await sql`insert into canonical_entity (id, user_id, canonical_key, label, entity_type, project_status, project_source, visibility)
      values (${id}, ${userId}, ${label.toLowerCase()}, ${label}, 'project', ${status}, 'manual', ${visibility})`
    return id
  }
  async function task(userId: string, text: string, opts: { project?: string; focusRank?: number; startAt?: Date; done?: boolean } = {}) {
    const id = randomUUID()
    await sql`insert into thought (id, user_id, raw_text, normalized_text, category, lifecycle_status)
      values (${id}, ${userId}, ${text}, ${text}, 'task', ${opts.done ? 'completed' : 'open'})`
    if (opts.project) await sql`insert into thought_entity (thought_id, entity_id, user_id) values (${id}, ${opts.project}, ${userId})`
    if (opts.focusRank !== undefined || opts.startAt) {
      const at = opts.startAt ?? new Date('2027-01-01T00:00:00Z')
      await sql`insert into temporal_event (user_id, thought_id, kind, active_period, time_precision, timezone, confidence, semantic_summary, start_at, focus_rank)
        values (${userId}, ${id}, 'task', ${`[${at.toISOString()},)`}, 'day', 'UTC', 1, ${text}, ${at.toISOString()}, ${opts.focusRank ?? null})`
    }
    return id
  }
  const ranks = async (userId: string) =>
    Object.fromEntries(
      (await sql`select label, project_focus_rank from canonical_entity where user_id = ${userId}`).map((r) => [r.label, r.project_focus_rank]),
    )

  it('the owner moves a project first or after another; unranked follow in label order', async () => {
    const a = await project(alice, 'Alpha')
    const b = await project(alice, 'Beta')
    const c = await project(alice, 'Gamma')
    await setProjectFocus({ userId: alice, projectEntityId: c })
    expect(await ranks(alice)).toEqual({ Gamma: 1, Alpha: 2, Beta: 3 })
    const out = await setProjectFocus({ userId: alice, projectEntityId: a, afterProjectEntityId: b })
    expect(out.orderedProjectEntityIds).toEqual([c, b, a])
    expect(await ranks(alice)).toEqual({ Gamma: 1, Beta: 2, Alpha: 3 })
  })

  it('refuses someone else’s project and a non-active one', async () => {
    const theirs = await project(bob, 'Bobs')
    const someday = await project(alice, 'Later', 'someday')
    await expect(setProjectFocus({ userId: alice, projectEntityId: theirs })).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(setProjectFocus({ userId: alice, projectEntityId: someday })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(await ranks(bob)).toEqual({ Bobs: null })
  })

  it('a project leaving active loses its rank', async () => {
    const a = await project(alice, 'Alpha')
    await setProjectFocus({ userId: alice, projectEntityId: a })
    for (const status of ['completed', 'someday', 'dismissed']) {
      await sql`update canonical_entity set project_status = 'active', project_focus_rank = 1 where id = ${a}`
      await sql`update canonical_entity set project_status = ${status} where id = ${a}`
      expect(await ranks(alice)).toEqual({ Alpha: null })
    }
  })

  it('the member sees their own next actions in focus order, then assigned work', async () => {
    const p = await project(alice, 'Launch', 'active', 'private')
    await task(alice, 'Later thing', { startAt: new Date('2027-03-01T00:00:00Z') })
    await task(alice, 'Top focus', { focusRank: 1, project: p })
    await task(alice, 'Done already', { focusRank: 0, done: true })
    await task(alice, 'Second focus', { focusRank: 2 })
    await sql`insert into assigned_tasks (id, assigner_id, assignee_id, title, created_via) values (${randomUUID()}, ${bob}, ${alice}, 'From Bob', 'person')`
    const mine = await memberNextActions(alice, alice, 5)
    expect(mine.items.map((i) => i.title)).toEqual(['Top focus', 'Second focus', 'Later thing', 'From Bob'])
    expect(mine.items[0]!.project).toEqual({ entityId: p, label: 'Launch' })
    expect(mine.privateCount).toBe(0)
    expect((await memberNextActions(alice, alice)).items).toHaveLength(3)
  })

  it('a colleague reads only tasks in company-visible projects; the rest is counted, not named', async () => {
    const shared = await project(alice, 'Shared', 'active', 'company')
    const hidden = await project(alice, 'Secret', 'active', 'private')
    await task(alice, 'Private focus', { focusRank: 1, project: hidden })
    await task(alice, 'Shared work', { focusRank: 2, project: shared })
    await task(alice, 'Loose private', { focusRank: 3 })
    await sql`insert into assigned_tasks (id, assigner_id, assignee_id, title, created_via) values (${randomUUID()}, ${bob}, ${alice}, 'Assigned secret', 'person')`
    const seen = await memberNextActions(bob, alice, 4)
    expect(seen.items).toEqual([{ kind: 'own', id: expect.any(String), title: 'Shared work', project: { entityId: shared, label: 'Shared' } }])
    expect(seen.privateCount).toBe(3)
    expect(JSON.stringify(seen)).not.toMatch(/Private focus|Loose private|Assigned secret|Secret/)
  })
})
