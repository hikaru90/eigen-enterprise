/** Drive's upload limit, core-owned: Drive, the Messages composer and the Drive area's header (core layout) read it (plan/phase-module-releases.md §10 step 5). */
export const DEFAULT_MAX_UPLOAD_BYTES = 100 * 1024 * 1024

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
