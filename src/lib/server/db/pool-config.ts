/**
 * Postgres pool settings from the environment (incident 2026-12-03). Unset takes the documented
 * default; a value that is set but not a positive integer throws at boot, never silently defaults.
 */
type Env = Record<string, string | undefined>

function positiveInt(env: Env, key: string, whenUnset: number, unit = ''): number {
  const raw = env[key] ?? ''
  if (!raw.trim()) return whenUnset
  const parsed = Number(raw.trim())
  if (!Number.isFinite(parsed) || parsed < 1 || !Number.isInteger(parsed)) {
    throw new Error(`${key} must be a positive integer${unit}, got: ${raw}`)
  }
  return parsed
}

/** Connections for HTTP requests (`DB_POOL_MAX`, default 20). */
export const requestPoolMax = (env: Env = process.env): number =>
  positiveInt(env, 'DB_POOL_MAX', 20)

/** Connections for background work: job queue, tickers, module ticks, agent and co-worker runs (`DB_BACKGROUND_POOL_MAX`, default 10). Agent runs hold one across each LLM call (db-scoped-complete.ts withDbUser), so this matches the capacity background work had in the shared pool before the split. */
export const backgroundPoolMax = (env: Env = process.env): number =>
  positiveInt(env, 'DB_BACKGROUND_POOL_MAX', 10)

/** Connections for statements run directly on `appSql`, for requests and for background work each (`DB_STATEMENT_POOL_MAX`, default 5). Never the pool their caller holds a connection of (incident 2026-12-07). */
export const statementPoolMax = (env: Env = process.env): number =>
  positiveInt(env, 'DB_STATEMENT_POOL_MAX', 5)

/** How long a caller waits for a pooled connection before failing loud (`DB_POOL_ACQUIRE_TIMEOUT_MS`, default 10 s). */
export const poolAcquireTimeoutMs = (env: Env = process.env): number =>
  positiveInt(env, 'DB_POOL_ACQUIRE_TIMEOUT_MS', 10_000, ' (milliseconds)')
