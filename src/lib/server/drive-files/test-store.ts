import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The Drive blob store every Postgres spec shares (tests only). The test database is one company
 * shared by every spec file running in parallel, and company-shared documents are readable across
 * it: a spec that reads company documents (retrieval, the intake) opens other specs' files too, so
 * their bytes must sit in one store. Blobs are content-addressed (same sha, same bytes), so parallel
 * writers never conflict.
 */
export function sharedTestDriveStore(): string {
  const dir = join(tmpdir(), 'ee-test-drive-store')
  mkdirSync(dir, { recursive: true })
  return dir
}
