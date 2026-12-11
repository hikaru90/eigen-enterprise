import type postgres from 'postgres'

/**
 * Data access of an official module (plan/phase-module-repos.md R4). Call these where the query
 * runs; both throw in a process without a database (the CLI, specs), never answer a stand-in.
 *
 *  - `db()`: the module's own connection — its login role on its own schema `mod_<id>`, where its
 *    migrations (`migrations/*.sql`) create its tables. The target for every module.
 *  - `companyTables()`: the app's pooled connection to company-level tables (no row-level
 *    security). Only for an official module whose tables were created by a core migration before
 *    module schemas existed and still live in the company schema (recap: 0234). Its code owns the
 *    table definitions; the tables move into `mod_<id>` in a later contract release.
 */
export type ModuleData = {
  db(): postgres.Sql
  companyTables(): Promise<postgres.Sql>
}
