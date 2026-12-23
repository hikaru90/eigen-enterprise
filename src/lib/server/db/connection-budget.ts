import { MODULE_DB_CONNECTION_LIMIT } from '../module-db'
import { backgroundPoolMax, requestPoolMax, statementPoolMax } from './pool-config'

/**
 * The company database's connection budget (plan/phase-module-tables.md, "Connection budget").
 * Postgres refuses every connection past max_connections, for everyone at once, so the worst case
 * of everything that connects must fit — checked at boot, never discovered as "too many clients":
 *
 *  - each core process: its pools (pool-config.ts: request + background + 2 × statement), the auth
 *    pool, the core's LISTEN connection (plugins/live.ts) and the admin connections (ADMIN below);
 *  - two core processes: both slots run during a blue/green switch;
 *  - every module role at its CONNECTION LIMIT (module-db.ts; it already covers two processes, and
 *    a company module's own process connects under the same role);
 *  - OPS_RESERVE for ee's backups (pg_dump), pg_cron/pg_net, migrations and a person's psql.
 */
type Env = Record<string, string | undefined>

/** Better Auth's own pool (auth-db.ts). */
export const AUTH_POOL_MAX = 5
/** The core's LISTEN connection (plugins/live.ts: postgres.js holds one per Sql, outside `max`). */
export const CORE_LISTEN_CONNECTIONS = 1
/**
 * Superuser connections outside the pools: the cached ones (brain intake 2, consolidation ledger 2,
 * the AI monthly limit 1, the plan 1) and up to 4 short-lived `createAdminSql` pools in flight
 * (job queue, notifications, health snapshots, the tool vectors each open one, use it, end it).
 */
export const ADMIN_CONNECTIONS = 10
/** Kept free for ops: backups, pg_cron/pg_net, migrations, a person's psql. */
export const OPS_RESERVE = 20
/** Core processes on one database at once: both slots during a blue/green switch. */
export const CORE_PROCESSES = 2

export function coreConnectionsPerProcess(env: Env = process.env): number {
  return (
    requestPoolMax(env) +
    backgroundPoolMax(env) +
    2 * statementPoolMax(env) +
    AUTH_POOL_MAX +
    CORE_LISTEN_CONNECTIONS +
    ADMIN_CONNECTIONS
  )
}

export type ConnectionBudget = { total: number; lines: string[] }

export function connectionBudget(input: { corePerProcess: number; moduleRoles: number }): ConnectionBudget {
  const core = CORE_PROCESSES * input.corePerProcess
  const modules = input.moduleRoles * MODULE_DB_CONNECTION_LIMIT
  return {
    total: core + modules + OPS_RESERVE,
    lines: [
      `${CORE_PROCESSES} core processes × ${input.corePerProcess} = ${core}`,
      `${input.moduleRoles} module roles × ${MODULE_DB_CONNECTION_LIMIT} (CONNECTION LIMIT) = ${modules}`,
      `ops reserve = ${OPS_RESERVE}`,
    ],
  }
}

/** Reads one server setting (`current_setting(name, true)`): null when this Postgres has no such setting. */
export type ReadSetting = (name: string) => Promise<string | null>

function intSetting(name: string, raw: string | null): number {
  const n = Number(raw)
  if (raw === null || !Number.isInteger(n) || n < 0)
    throw new Error(`the database's ${name} is not a number (got ${JSON.stringify(raw)}), so the connection budget cannot be checked`)
  return n
}

/**
 * Throws, with the arithmetic and what to change, when the worst case does not fit the server.
 * `reserved_connections` exists from Postgres 16 on; before that there is no such reservation.
 */
export async function assertConnectionBudget(
  read: ReadSetting,
  input: { corePerProcess: number; moduleRoles: number },
): Promise<ConnectionBudget & { available: number }> {
  const max = intSetting('max_connections', await read('max_connections'))
  const superuser = intSetting('superuser_reserved_connections', await read('superuser_reserved_connections'))
  const pg16 = await read('reserved_connections')
  const reserved = superuser + (pg16 === null ? 0 : intSetting('reserved_connections', pg16))
  const available = max - reserved
  const budget = connectionBudget(input)
  if (budget.total > available)
    throw new Error(
      `the database cannot take this eigenEnterprise's worst case ${budget.total} connections (${budget.lines.join('; ')}): ` +
        `${available} available (max_connections ${max} − ${reserved} reserved). On an ee server this release's installer sets it: ` +
        `run \`ee upgrade\` (or this release's install.sh) — its \`ee bootstrap\` writes max_connections to conf.d/ee.conf and restarts ` +
        `Postgres once. Elsewhere raise max_connections or lower DB_POOL_MAX / DB_BACKGROUND_POOL_MAX / DB_STATEMENT_POOL_MAX.`,
    )
  return { ...budget, available }
}
