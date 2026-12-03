import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Access before ranking (plan/phase-brain-wiki.md Appendix A): every member-facing company-graph
 * query over a table that carries access keys (brain_content, brain_content_entity, brain_activity)
 * applies brainAccessCondition to that table. Pinned per reader file: each such table a query reads
 * (FROM or JOIN) has its own brainAccessCondition(<table>.accessKeys, reader) in the same file, and
 * there are at least as many conditions as reads. A new reader file must be added here.
 */

const READER_FILES = ['search.ts', 'read.ts']
const ACCESS_TABLES = ['brainContent', 'brainContentEntity', 'brainActivity']

describe('company graph reads go through brainAccessCondition', () => {
  for (const file of READER_FILES) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8')
      for (const table of ACCESS_TABLES) {
        const reads = [...src.matchAll(new RegExp(`\\.(from|innerJoin|leftJoin)\\(${table}\\b`, 'g'))].length + [...src.matchAll(new RegExp(`FROM \\$\\{${table}\\}`, 'g'))].length
        const conditions = [...src.matchAll(new RegExp(`brainAccessCondition\\(${table}\\.accessKeys, reader\\)`, 'g'))].length
        expect(conditions, `${file}: ${table} is read ${reads}× but filtered ${conditions}×`).toBeGreaterThanOrEqual(reads)
      }
      expect(src).not.toMatch(/sql\.raw\(/)
    })
  }
})
