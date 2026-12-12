import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Moved from modules/repos/files.spec.ts when Repos left for hikaru90/ee-mod-repos: the migration stays
// in the core, so its check does too. The module repo keeps the half about its own Drizzle schema.
describe('migration 0161 is expand/contract (D15): the old blue-green slot keeps working', () => {
  const sql = readFileSync('drizzle/0161_repo_files.sql', 'utf8')
  it('does not drop repo_sources.doc_shas; the drop ships one release later', () => {
    expect(sql).not.toMatch(/DROP\s+COLUMN[^;]*doc_shas/i)
    expect(sql).toContain('dropped in a later release (D15)')
  })
})
