import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { computeLexicalText } from '$lib/server/memory/lexical-text'

/**
 * Wish f3bd0f54 (GDPR) against the test database (DATABASE_URL; skipped
 * without it): removing a member deletes their account (access ends), keeps
 * no name or email of theirs, and anonymizes the person entity other members'
 * memory holds for them; what they did reads "Former member".
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('former members (Postgres)', () => {
  let sql: postgres.Sql
  const tag = randomUUID().slice(0, 8)
  const ana = `former-a-${tag}`
  const bob = `former-b-${tag}`
  const anaName = `Ana Silva ${tag}`
  const anaEmail = `${ana}@example.test`
  let personId = ''
  let aliasedId = ''
  let otherId = ''

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    await sql`insert into "user" (id, name, email) values
      (${ana}, ${anaName}, ${anaEmail}),
      (${bob}, 'Bob', ${`${bob}@example.test`})`
    ;[{ id: personId }] = await sql`insert into canonical_entity (user_id, canonical_key, label, entity_type)
      values (${bob}, ${computeLexicalText(anaName)}, ${anaName}, 'person') returning id`
    ;[{ id: aliasedId }] = await sql`insert into canonical_entity (user_id, canonical_key, label, entity_type)
      values (${bob}, ${`ana-s-${tag}`}, 'Ana S.', 'person') returning id`
    await sql`insert into entity_alias (user_id, canonical_entity_id, alias_text) values (${bob}, ${aliasedId}, ${anaEmail})`
    ;[{ id: otherId }] = await sql`insert into canonical_entity (user_id, canonical_key, label, entity_type)
      values (${bob}, ${computeLexicalText(anaName + ' gmbh')}, ${anaName + ' GmbH'}, 'organization') returning id`
  })

  afterAll(async () => {
    await sql`delete from former_member where user_id in (${ana}, ${bob})`
    await sql`delete from "user" where id in (${ana}, ${bob})`
    await sql.end()
  })

  it('members.remove deletes the account, keeps no name, and anonymizes their person entities', async () => {
    const { dbMemberStore } = await import('./db-store')
    const { formerMemberName, formerMemberNames } = await import('./former')
    expect(await formerMemberName(ana)).toBeNull()

    await dbMemberStore.removeMember(ana)

    expect(await sql`select id from "user" where id = ${ana}`).toHaveLength(0)
    expect(await dbMemberStore.getMember(ana)).toBeNull()
    const [row] = await sql`select name, email from former_member where user_id = ${ana}`
    expect(row).toEqual({ name: '', email: '' })
    expect(await formerMemberName(ana)).toBe('Former member')
    const names = await formerMemberNames([ana, `nobody-${tag}`])
    expect(names.get(ana)).toBe('Former member')
    expect(names.has(`nobody-${tag}`)).toBe(false)
    expect(await formerMemberNames([])).toEqual(new Map())

    const entities = await sql`select id, label, canonical_key from canonical_entity where user_id = ${bob} order by label`
    const byId = new Map(entities.map((e) => [e.id, e]))
    expect(byId.get(personId)?.label).toBe('Former member')
    expect(byId.get(aliasedId)?.label).toBe('Former member')
    expect(String(byId.get(personId)?.canonical_key)).not.toContain('ana')
    expect(byId.get(otherId)?.label).toBe(anaName + ' GmbH')
    expect(await sql`select 1 from entity_alias where canonical_entity_id in (${personId}, ${aliasedId})`).toHaveLength(0)
  })
})
