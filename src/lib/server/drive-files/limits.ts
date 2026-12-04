/** Drive's upload limit, core-owned: Drive, the Messages composer and the Drive area's header (core layout) read it (plan/phase-module-releases.md §10 step 5). */
export const DEFAULT_MAX_UPLOAD_BYTES = 100 * 1024 * 1024

/**
 * The largest Drive file (wish 39774b9d): 5 GB. Bigger than one request can
 * carry, so the browser sends such a file in parts (modules/drive/upload-sessions.ts);
 * DEFAULT_MAX_UPLOAD_BYTES above stays the limit of one request body.
 */
export const DEFAULT_MAX_FILE_BYTES = 5 * 1024 ** 3

/** DRIVE_MAX_FILE_BYTES when set (a positive whole number, never below the request limit), else 5 GB. */
export function resolveMaxFileBytes(env: Record<string, string | undefined>): number {
  const raw = env.DRIVE_MAX_FILE_BYTES?.trim()
  const n = raw ? Number(raw) : DEFAULT_MAX_FILE_BYTES
  if (raw && (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0))
    throw new Error(`DRIVE_MAX_FILE_BYTES must be a positive whole number of bytes, got "${raw}"`)
  const request = resolveMaxUploadBytes(env)
  if (n < request)
    throw new Error(`DRIVE_MAX_FILE_BYTES (${n}) is below DRIVE_MAX_UPLOAD_BYTES (${request}); a Drive file must fit at least one request`)
  return n
}

/** DRIVE_MAX_UPLOAD_BYTES when set (must be a positive integer, else refuse), else 100 MB. */
export function resolveMaxUploadBytes(env: Record<string, string | undefined>): number {
  const raw = env.DRIVE_MAX_UPLOAD_BYTES?.trim()
  if (!raw) return DEFAULT_MAX_UPLOAD_BYTES
  const n = Number(raw)
  if (!Number.isSafeInteger(n) || n <= 0)
    throw new Error(`DRIVE_MAX_UPLOAD_BYTES must be a positive whole number of bytes, got "${raw}"`)
  return n
}

/** A byte count as people read it (Drive's header, size errors). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}
