import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * memory.company_projects against Postgres under real row-level security (withDbUser): a colleague's
 * private project and its next action never appear; closures in a project are counted with private
 * ones included; a completed project is listed for 14 days (drizzle/0260 trigger). Skipped without DATABASE_URL.
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('company projects (Postgres)', () => {
  let sql: postgres.Sql
  let ann: string
  let ben: string
  let load: typeof import('./company-projects-live').loadCompanyProjects

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    load = (await import('./company-projects-live')).loadCompanyProjects
  })
  beforeEach(async () => {
    ann = `pg-cp-a-${randomUUID()}`
    ben = `pg-cp-b-${randomUUID()}`
    for (const [id, name] of [[ann, 'Ann'], [ben, 'Ben']] as const) {
      await sql`insert into "user" (id, name, email) values (${id}, ${name}, ${`${id}@example.test`})`
      await sql`insert into ontology_entity_kind (user_id, key, name, definition, kind_type) values (${id}, 'task', 'Task', 'Task', 'thought_category')`
    }
    return async () => {
      await sql`delete from task_closure where principal_id in (${ann}, ${ben})`
      await sql`delete from assigned_tasks where assigner_id in (${ann}, ${ben})`
      for (const id of [ann, ben]) {
        await sql`delete from thought where user_id = ${id}`
        await sql`delete from canonical_entity where user_id = ${id}`
        await sql`delete from "user" where id = ${id}`
      }
    }
  })
  afterAll(async () => {
    await sql.end()
  })

  async function project(userId: string, label: string, visibility: 'company' | 'private', status = 'active') {
    const id = randomUUID()
    await sql`insert into canonical_entity (id, user_id, canonical_key, label, entity_type, project_status, project_source, visibility)
      values (${id}, ${userId}, ${label.toLowerCase()}, ${label}, 'project', ${status}, 'manual', ${visibility})`
    return id
  }
  async function nextAction(userId: string, projectId: string, text: string) {
    const id = randomUUID()
    await sql`insert into thought (id, user_id, raw_text, normalized_text, category, lifecycle_status) values (${id}, ${userId}, ${text}, ${text}, 'task', 'open')`
    await sql`insert into thought_entity (thought_id, entity_id, user_id) values (${id}, ${projectId}, ${userId})`
    await sql`update canonical_entity set next_action_thought_id = ${id} where id = ${projectId}`
  }
  async function taskThought(userId: string, projectId: string, lifecycle: 'open' | 'completed' | 'archived') {
    const id = randomUUID()
    await sql`insert into thought (id, user_id, raw_text, normalized_text, category, lifecycle_status) values (${id}, ${userId}, 'step', 'step', 'task', ${lifecycle})`
    await sql`insert into thought_entity (thought_id, entity_id, user_id) values (${id}, ${projectId}, ${userId})`
  }
  async function assigned(assigner: string, assignee: string, projectId: string, status: 'open' | 'done') {
    await sql`insert into assigned_tasks (id, assigner_id, assignee_id, title, status, created_via, project_entity_id)
      values (${randomUUID()}, ${assigner}, ${assignee}, 'step', ${status}, 'person', ${projectId})`
  }
  async function closure(principalId: string, projectId: string, closedAt: Date) {
    await sql`insert into task_closure (principal_id, closed_at, task_store, task_ref, project_entity_id, shared)
      values (${principalId}, ${closedAt}, 'thought', ${randomUUID()}, ${projectId}, false)`
  }

  it('lists own + colleagues’ shared projects; a colleague’s private project and its next action never leak', async () => {
    const mine = await project(ann, 'Mine', 'private')
    const shared = await project(ben, 'Shared', 'company')
    const secret = await project(ben, 'Secret', 'private')
    await nextAction(ben, shared, 'Call Acme')
    await nextAction(ben, secret, 'Hidden plan')
    const out = await load(ann)
    const ids = out.projects.map((p) => p.id)
    expect(ids).toContain(mine)
    expect(ids).toContain(shared)
    expect(ids).not.toContain(secret)
    expect(JSON.stringify(out)).not.toMatch(/Secret|Hidden plan/)
    const s = out.projects.find((p) => p.id === shared)!
    expect(s).toMatchObject({ owner: { id: ben, name: 'Ben' }, nextAction: { title: 'Call Acme', responsibleId: ben }, gtdGroup: 'active' })
    expect(out.projects.find((p) => p.id === mine)!.gtdGroup).toBe('stalled')
  })

  it('closedThisWeek counts private closures in the project, only the last 7 days', async () => {
    const shared = await project(ben, 'Shared', 'company')
    await closure(ben, shared, new Date(Date.now() - 86_400_000))
    await closure(ben, shared, new Date(Date.now() - 2 * 86_400_000))
    await closure(ben, shared, new Date(Date.now() - 9 * 86_400_000))
    const out = await load(ann)
    expect(out.projects.find((p) => p.id === shared)!.closedThisWeek).toBe(2)
  })

  it('tasks counts every task of the project from both stores (done / total), archived ones left out', async () => {
    const shared = await project(ben, 'Shared', 'company')
    await taskThought(ben, shared, 'completed')
    await taskThought(ben, shared, 'open')
    await taskThought(ben, shared, 'archived')
    await assigned(ben, ann, shared, 'done')
    await assigned(ben, ann, shared, 'open')
    await assigned(ben, ann, shared, 'open')
    const out = await load(ann)
    expect(out.projects.find((p) => p.id === shared)!.tasks).toEqual({ done: 2, total: 5 })
    await sql`delete from assigned_tasks where assigner_id = ${ben}`
  })

  it('a completed project is done for 14 days, then left out; reopening clears its completion time', async () => {
    const p = await project(ben, 'Shipped', 'company')
    await sql`update canonical_entity set project_status = 'completed' where id = ${p}`
    const [row] = await sql`select project_completed_at from canonical_entity where id = ${p}`
    expect(row!.project_completed_at).toBeInstanceOf(Date)
    expect((await load(ann)).projects.find((x) => x.id === p)!.gtdGroup).toBe('done')
    await sql`update canonical_entity set project_completed_at = now() - interval '15 days' where id = ${p}`
    expect((await load(ann)).projects.map((x) => x.id)).not.toContain(p)
    await sql`update canonical_entity set project_status = 'active' where id = ${p}`
    const [back] = await sql`select project_completed_at from canonical_entity where id = ${p}`
    expect(back!.project_completed_at).toBeNull()
  })

  it('who keeps projects that member owns', async () => {
    const a = await project(ann, 'Anns', 'company')
    const b = await project(ben, 'Bens', 'company')
    const ids = (await load(ann, { who: ben })).projects.map((p) => p.id)
    expect(ids).toContain(b)
    expect(ids).not.toContain(a)
  })
})
