/**
 * The company export's table plan (plan/phase-export.md §2, §6). Every table
 * in the database has exactly one rule; a table without one, or a rule for a
 * table that no longer exists, stops the export loudly. "Everything" is the
 * live catalog, not a list someone remembered to update.
 *
 * - `full`: every row, every column except `secret` ones (never leave in plain text).
 * - `private-as-meta`: rows matching `privateWhen` (a SQL predicate over the
 *   row) keep only their `meta` columns; every other row is exported in full.
 *   Every column must be named as meta, content or secret — an unnamed column
 *   is an error, never a guess.
 * - `excluded`: not exported, with the reason written down (sessions, caches,
 *   rows derived from other tables). The manifest lists every exclusion.
 */

export type TableRule =
  | {
      export: 'full'
      secret?: readonly string[]
      /** The app itself drops this table at some point: no table is fine, but while it exists it is exported. */
      mayBeAbsent?: true
    }
  | {
      export: 'private-as-meta'
      /** SQL predicate over the row (alias `t`) that is true for a member's private row. */
      privateWhen: string
      meta: readonly string[]
      content: readonly string[]
      secret?: readonly string[]
    }
  | { export: 'excluded'; reason: string }

/** table name (`name` in public, `schema.name` elsewhere) → its columns, in catalog order. */
export type Catalog = Record<string, readonly string[]>

export type TablePlan =
  | { table: string; export: 'excluded'; reason: string }
  | { table: string; export: 'rows'; sql: string; secret: string[]; hasPrivate: boolean }

export class ExportPlanError extends Error {
  constructor(readonly problems: string[]) {
    super(`company export refused — the table rules don't match the database:\n- ${problems.join('\n- ')}`)
    this.name = 'ExportPlanError'
  }
}

const IDENT = /^[a-z_][a-z0-9_]*$/

function ident(name: string): string {
  if (!IDENT.test(name)) throw new ExportPlanError([`not a plain identifier: ${JSON.stringify(name)}`])
  return `"${name}"`
}

/**
 * A module's own schema (plan/phase-module-tables.md): `mod_<id>`. Its tables are the module's,
 * named by whoever wrote the module, so the core has no rule per table: every one is exported in
 * full (MODULE_TABLE_RULE), and its name is quoted as it is.
 */
export const MODULE_SCHEMA = /^mod_[a-z][a-z0-9]*(_[a-z0-9]+)*$/
export const MODULE_TABLE_RULE: TableRule = { export: 'full' }
const schemaOf = (t: string) => (t.includes('.') ? t.slice(0, t.indexOf('.')) : 'public')
const isModuleTable = (t: string) => MODULE_SCHEMA.test(schemaOf(t))

/** `contact` (public schema), `eigen_graph.node` or a module's `mod_x_tracker.Entries` → a quoted table reference. */
function tableRef(name: string): string {
  if (isModuleTable(name)) {
    const dot = name.indexOf('.')
    return `"${name.slice(0, dot)}"."${name.slice(dot + 1).replace(/"/g, '""')}"`
  }
  return name.split('.').map(ident).join('.')
}

/**
 * Checks the rules against the catalog and builds one SELECT per exported table. Pure.
 * `excludedSchemas`: whole schemas left out with a reason (server plumbing, derived data).
 */
export function planCompanyExport(
  catalog: Catalog,
  rulesIn: Record<string, TableRule>,
  excludedSchemas: Record<string, string> = {},
  /**
   * Legacy core tables a module adopted (src/lib/server/module-db-adopt.ts): old name → its name in
   * the module schema. Once adopted, the table keeps its core rule under the new name (a member's
   * recap stays private-as-meta, not "module table, in full"); before, the rule stays where it is.
   */
  adopted: Record<string, string> = {},
): TablePlan[] {
  const problems: string[] = []
  const rules: Record<string, TableRule> = { ...rulesIn }
  const keptRule = new Set<string>()
  for (const [legacy, moved] of Object.entries(adopted)) {
    if (!catalog[moved] || !rules[legacy]) continue
    if (catalog[legacy])
      problems.push(`${legacy}: is both in the company schema and adopted as ${moved}; export refused until one is gone`)
    rules[moved] = rules[legacy]
    delete rules[legacy]
    keptRule.add(moved)
  }
  // Every table of a module's own schema is exported in full (its module named it, not the core).
  for (const t of Object.keys(catalog)) {
    if (!isModuleTable(t) || keptRule.has(t)) continue
    if (rules[t]) problems.push(`${t}: a module's own table needs no rule (every one is exported in full)`)
  }
  const all: Record<string, TableRule> = { ...rules, ...Object.fromEntries(Object.keys(catalog).filter((t) => isModuleTable(t) && !keptRule.has(t)).map((t) => [t, MODULE_TABLE_RULE])) }
  const schemaExcluded = Object.keys(catalog).filter((t) => excludedSchemas[schemaOf(t)] !== undefined).sort()
  const tables = Object.keys(catalog).filter((t) => excludedSchemas[schemaOf(t)] === undefined).sort()
  for (const t of schemaExcluded) if (all[t]) problems.push(`${t}: has a rule but its whole schema is excluded`)

  for (const t of tables) if (!all[t]) problems.push(`${t}: no export rule (classify it in src/lib/server/export/company/rules.ts)`)
  for (const [t, rule] of Object.entries(all))
    if (!catalog[t] && !(rule.export === 'full' && rule.mayBeAbsent)) problems.push(`${t}: has a rule but is not in the database`)

  for (const t of tables) {
    const rule = all[t]
    if (!rule || rule.export === 'excluded') continue
    const cols = new Set(catalog[t])
    for (const c of rule.secret ?? []) if (!cols.has(c)) problems.push(`${t}.${c}: marked secret but no such column`)
    if (rule.export === 'private-as-meta') {
      const named = [...rule.meta, ...rule.content, ...(rule.secret ?? [])]
      const seen = new Set<string>()
      for (const c of named) {
        if (!cols.has(c)) problems.push(`${t}.${c}: named in the rule but no such column`)
        if (seen.has(c)) problems.push(`${t}.${c}: named twice (meta, content and secret are exclusive)`)
        seen.add(c)
      }
      for (const c of catalog[t]) if (!seen.has(c)) problems.push(`${t}.${c}: unclassified column (meta, content or secret)`)
      if (rule.meta.length === 0) problems.push(`${t}: a private row needs at least one meta column`)
    }
  }
  if (problems.length) throw new ExportPlanError(problems)

  const planned = tables.map((t): TablePlan => {
    const rule = all[t]
    if (rule.export === 'excluded') return { table: t, export: 'excluded', reason: rule.reason }
    const secret = [...(rule.secret ?? [])]
    const full = secret.reduce((expr, c) => `${expr} - '${c}'`, 'to_jsonb(t)')
    if (rule.export === 'full') {
      return { table: t, export: 'rows', secret, hasPrivate: false, sql: `SELECT ${full} AS row FROM ${tableRef(t)} t` }
    }
    const meta = rule.meta.map((c) => `'${c}', t.${ident(c)}`).join(', ')
    const row =
      `CASE WHEN (${rule.privateWhen}) ` +
      `THEN jsonb_build_object(${meta}) || '{"_private": true}'::jsonb ` +
      `ELSE ${full} END`
    return { table: t, export: 'rows', secret, hasPrivate: true, sql: `SELECT ${row} AS row FROM ${tableRef(t)} t` }
  })
  return [
    ...planned,
    ...schemaExcluded.map((t): TablePlan => ({ table: t, export: 'excluded', reason: excludedSchemas[schemaOf(t)] })),
  ]
}
