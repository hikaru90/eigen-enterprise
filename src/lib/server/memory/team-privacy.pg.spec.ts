import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { activateTenantDbSession } from '$lib/server/db/tenant-session'

/**
 * memory.team_overview's next actions under real row-level security (eigen_app role): a colleague's
 * private tasks are invisible in the viewer's session, so they must be counted as the member —
 * counts only, titles never. Skipped without DATABASE_URL.
 */

const { held } = vi.hoisted(() => ({ held: { db: null as unknown } }))
vi.mock('$lib/server/db', () => ({ getDb: () => held.db }))

import { memberNextActions, memberNextActionsCounted, type AsMember } from './project-focus'

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('team overview privacy across RLS (Postgres)', () => {
  let sql: postgres.Sql
  let viewerConn: postgres.Sql
  let alice: string
  let bob: string
  let carol: string

  /** Runs fn with getDb() bound to a connection in `memberId`'s RLS session (what withDbUser does live). */
  const asMember: AsMember = async (memberId, fn) => {
    const conn = session()
    const before = held.db
    try {
      await activateTenantDbSession(conn, memberId)
      held.db = drizzle(conn, { schema }) as unknown as AppDatabase
      return await fn()
    } finally {
      held.db = before
      await conn.end()
    }
  }

  /** One connection, so SET ROLE + app.current_user_id hold for every query on it. */
  const session = () => postgres(url!, { prepare: false, max: 1, onnotice: () => {} })

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 4, onnotice: () => {} })
  })
  beforeEach(async () => {
    alice = `pg-team-a-${randomUUID()}`
    bob = `pg-team-b-${randomUUID()}`
    carol = `pg-team-c-${randomUUID()}`
    for (const id of [alice, bob, carol]) {
      await sql`insert into "user" (id, name, email) values (${id}, ${id}, ${`${id}@example.test`})`
      await sql`insert into ontology_entity_kind (user_id, key, name, definition, kind_type) values (${id}, 'task', 'Task', 'Task', 'thought_category')`
    }
    viewerConn = session()
    await activateTenantDbSession(viewerConn, bob)
    held.db = drizzle(viewerConn, { schema }) as unknown as AppDatabase
    return async () => {
      await viewerConn.end()
      await sql`delete from assigned_tasks where assignee_id in (${alice}, ${bob})`
      for (const id of [alice, bob, carol]) {
        await sql`delete from thought where user_id = ${id}`
        await sql`delete from "user" where id = ${id}`
      }
    }
  })
  afterAll(async () => {
    await sql.end()
  })

  async function project(userId: string, label: string, visibility: 'company' | 'private') {
    const id = randomUUID()
    await sql`insert into canonical_entity (id, user_id, canonical_key, label, entity_type, project_status, project_source, visibility)
      values (${id}, ${userId}, ${label.toLowerCase()}, ${label}, 'project', 'active', 'manual', ${visibility})`
    return id
  }
  async function task(userId: string, text: string, focusRank: number, project?: string) {
    const id = randomUUID()
    await sql`insert into thought (id, user_id, raw_text, normalized_text, category, lifecycle_status)
      values (${id}, ${userId}, ${text}, ${text}, 'task', 'open')`
    if (project) await sql`insert into thought_entity (thought_id, entity_id, user_id) values (${id}, ${project}, ${userId})`
    const at = new Date('2027-01-01T00:00:00Z')
    await sql`insert into temporal_event (user_id, thought_id, kind, active_period, time_precision, timezone, confidence, semantic_summary, start_at, focus_rank)
      values (${userId}, ${id}, 'task', ${`[${at.toISOString()},)`}, 'day', 'UTC', 1, ${text}, ${at.toISOString()}, ${focusRank})`
  }

  async function seed() {
    const shared = await project(alice, 'Shared', 'company')
    const hidden = await project(alice, 'Secret', 'private')
    await task(alice, 'Private focus', 1, hidden)
    await task(alice, 'Shared work', 2, shared)
    await task(alice, 'Loose private', 3)
    // Assigned by a third party (not the viewer): only assigner + assignee may read it.
    await sql`insert into assigned_tasks (id, assigner_id, assignee_id, title, created_via) values (${randomUUID()}, ${carol}, ${alice}, 'Assigned secret', 'person')`
    return { shared }
  }

  it('in the viewer’s own session the private rows are invisible, so they would go uncounted', async () => {
    await seed()
    const naive = await memberNextActions(bob, alice, 4)
    expect(naive.items.map((i) => i.title)).toEqual(['Shared work'])
    // Only the assigned task is counted (assigned_tasks has no RLS); both private thoughts are missed.
    expect(naive.privateCount).toBe(1)
  })

  it('counted as the member: private work is counted, never named', async () => {
    const { shared } = await seed()
    const seen = await memberNextActionsCounted(bob, alice, 4, asMember)
    expect(seen.items).toEqual([{ kind: 'own', id: expect.any(String), title: 'Shared work', project: { entityId: shared, label: 'Shared' } }])
    expect(seen.privateCount).toBe(3)
    expect(JSON.stringify(seen)).not.toMatch(/Private focus|Loose private|Assigned secret|Secret/)
    // The viewer's session is back afterwards.
    expect(held.db).not.toBeNull()
    expect((await viewerConn`select current_setting('app.current_user_id') as u`)[0]!.u).toBe(bob)
  })

  it('the member’s own row reads everything in their own session, titled', async () => {
    await seed()
    held.db = drizzle(viewerConn, { schema }) as unknown as AppDatabase
    await activateTenantDbSession(viewerConn, alice)
    const runner = vi.fn(asMember)
    const mine = await memberNextActionsCounted(alice, alice, 4, runner as unknown as AsMember)
    expect(runner).not.toHaveBeenCalled()
    expect(mine.items.map((i) => i.title)).toEqual(['Private focus', 'Shared work', 'Loose private', 'Assigned secret'])
    expect(mine.privateCount).toBe(0)
  })
})
