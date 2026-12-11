import { describe, expect, it } from 'vitest'
import { ExportPlanError, planCompanyExport, type TableRule } from './plan'

const catalog = {
  contact: ['id', 'owner_id', 'shared', 'name', 'email', 'created_at'],
  session: ['id', 'token', 'user_id'],
  llm_key: ['id', 'provider', 'api_key'],
}

const rules: Record<string, TableRule> = {
  contact: {
    export: 'private-as-meta',
    privateWhen: 'NOT t.shared',
    meta: ['id', 'owner_id', 'shared', 'created_at'],
    content: ['name', 'email'],
  },
  session: { export: 'excluded', reason: 'sign-in sessions; nobody moves them' },
  llm_key: { export: 'full', secret: ['api_key'] },
}

function problems(fn: () => unknown): string[] {
  try {
    fn()
  } catch (e) {
    if (e instanceof ExportPlanError) return e.problems
    throw e
  }
  throw new Error('expected an ExportPlanError')
}

describe('planCompanyExport', () => {
  it('plans every table: excluded with its reason, secrets dropped, private rows as metadata', () => {
    const plan = planCompanyExport(catalog, rules)
    expect(plan.map((p) => p.table)).toEqual(['contact', 'llm_key', 'session'])
    expect(plan[2]).toEqual({ table: 'session', export: 'excluded', reason: 'sign-in sessions; nobody moves them' })
    const key = plan[1]
    expect(key).toMatchObject({ export: 'rows', secret: ['api_key'], hasPrivate: false })
    expect(key.export === 'rows' && key.sql).toBe(`SELECT to_jsonb(t) - 'api_key' AS row FROM "llm_key" t`)
    const contact = plan[0]
    expect(contact.export === 'rows' && contact.sql).toBe(
      `SELECT CASE WHEN (NOT t.shared) THEN jsonb_build_object('id', t."id", 'owner_id', t."owner_id", 'shared', t."shared", 'created_at', t."created_at") || '{"_private": true}'::jsonb ELSE to_jsonb(t) END AS row FROM "contact" t`,
    )
  })

  it('refuses a table without a rule and a rule without a table', () => {
    const p = problems(() =>
      planCompanyExport({ ...catalog, new_thing: ['id'] }, { ...rules, gone: { export: 'full' } }),
    )
    expect(p).toContain('new_thing: no export rule (classify it in src/lib/server/export/company/rules.ts)')
    expect(p).toContain('gone: has a rule but is not in the database')
  })

  it('a table the app drops itself is exported while it exists and not missed once it is gone', () => {
    const withLegacy: Record<string, TableRule> = { ...rules, legacy: { export: 'full', mayBeAbsent: true } }
    expect(planCompanyExport({ ...catalog, legacy: ['id'] }, withLegacy).find((p) => p.table === 'legacy')).toMatchObject({ export: 'rows' })
    expect(planCompanyExport(catalog, withLegacy).map((p) => p.table)).toEqual(['contact', 'llm_key', 'session'])
  })

  it('refuses an unclassified column on a table with private rows', () => {
    const p = problems(() =>
      planCompanyExport({ ...catalog, contact: [...catalog.contact, 'notes'] }, rules),
    )
    expect(p).toEqual(['contact.notes: unclassified column (meta, content or secret)'])
  })

  it('refuses a column named twice or a column that does not exist', () => {
    const p = problems(() =>
      planCompanyExport(catalog, {
        ...rules,
        contact: { ...(rules.contact as Extract<TableRule, { export: 'private-as-meta' }>), content: ['name', 'email', 'id', 'phone'] },
        llm_key: { export: 'full', secret: ['token'] },
      }),
    )
    expect(p).toEqual(
      expect.arrayContaining([
        'contact.id: named twice (meta, content and secret are exclusive)',
        'contact.phone: named in the rule but no such column',
        'llm_key.token: marked secret but no such column',
      ]),
    )
  })
})

describe('planCompanyExport: modules’ own tables (plan/phase-module-tables.md)', () => {
  it('exports every table of every mod_* schema in full, whatever its module named it, with no rule', () => {
    const plan = planCompanyExport(
      { ...catalog, 'mod_contacts.items': ['id'], 'mod_x_tracker.Time "Entries"': ['id', 'minutes'] },
      rules,
    )
    expect(plan.find((p) => p.table === 'mod_contacts.items')).toEqual({
      table: 'mod_contacts.items',
      export: 'rows',
      secret: [],
      hasPrivate: false,
      sql: 'SELECT to_jsonb(t) AS row FROM "mod_contacts"."items" t',
    })
    expect(plan.find((p) => p.table === 'mod_x_tracker.Time "Entries"')).toMatchObject({
      sql: 'SELECT to_jsonb(t) AS row FROM "mod_x_tracker"."Time ""Entries""" t',
    })
  })

  it('refuses a core rule for a module table (the module owns it), and a schema that only looks like one', () => {
    expect(problems(() => planCompanyExport({ ...catalog, 'mod_a.t': ['id'] }, { ...rules, 'mod_a.t': { export: 'excluded', reason: 'x' } }))).toEqual([
      "mod_a.t: a module's own table needs no rule (every one is exported in full)",
    ])
    expect(problems(() => planCompanyExport({ ...catalog, 'mod_.t': ['id'] }, rules))).toContain(
      'mod_.t: no export rule (classify it in src/lib/server/export/company/rules.ts)',
    )
  })
})

describe('planCompanyExport: tables a module adopted from the company schema', () => {
  const recapRule: TableRule = { export: 'private-as-meta', privateWhen: 'true', meta: ['id', 'member_id'], content: ['body'] }
  const adopted = { recap_deliveries: 'mod_recap.recap_deliveries' }

  it('before adoption the core rule applies in the company schema', () => {
    const plan = planCompanyExport({ recap_deliveries: ['id', 'member_id', 'body'] }, { recap_deliveries: recapRule }, {}, adopted)
    expect(plan[0]).toMatchObject({ table: 'recap_deliveries', hasPrivate: true })
  })

  it('after adoption the same rule follows the table into mod_recap (a member’s recap stays private)', () => {
    const plan = planCompanyExport({ 'mod_recap.recap_deliveries': ['id', 'member_id', 'body'] }, { recap_deliveries: recapRule }, {}, adopted)
    expect(plan).toHaveLength(1)
    expect(plan[0]).toMatchObject({ table: 'mod_recap.recap_deliveries', hasPrivate: true })
    expect((plan[0] as { sql: string }).sql).toContain('FROM "mod_recap"."recap_deliveries" t')
  })

  it('refuses when the table is in both places', () => {
    expect(() =>
      planCompanyExport(
        { recap_deliveries: ['id', 'member_id', 'body'], 'mod_recap.recap_deliveries': ['id', 'member_id', 'body'] },
        { recap_deliveries: recapRule },
        {},
        adopted,
      ),
    ).toThrow(ExportPlanError)
  })
})
