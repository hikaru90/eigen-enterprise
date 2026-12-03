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

/** Connections for HTTP requests (`DB_POOL_MAX`, default 10). */
export const requestPoolMax = (env: Env = process.env): number =>
  positiveInt(env, 'DB_POOL_MAX', 10)

/** Connections for background loops: job queue, tickers, module ticks (`DB_BACKGROUND_POOL_MAX`, default 3). */
export const backgroundPoolMax = (env: Env = process.env): number =>
  positiveInt(env, 'DB_BACKGROUND_POOL_MAX', 3)

/** How long a caller waits for a pooled connection before failing loud (`DB_POOL_ACQUIRE_TIMEOUT_MS`, default 10 s). */
export const poolAcquireTimeoutMs = (env: Env = process.env): number =>
  positiveInt(env, 'DB_POOL_ACQUIRE_TIMEOUT_MS', 10_000, ' (milliseconds)')
