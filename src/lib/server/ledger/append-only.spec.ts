import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Conformance (plan/phase-business-ledger.md §4.1): no code path updates, deletes or truncates
 * ledger events. The database refuses them too (migration 0299); this fails the gate before a
 * refusal would surface at runtime. The migrations and the specs that prove the refusal are the
 * only places allowed to name these statements.
 */

const root = join(__dirname, '..', '..', '..', '..')
const SCANNED = ['src', 'modules', 'scripts']
const EXCLUDED = new Set(['src/lib/server/ledger/append-only.spec.ts', 'src/lib/server/ledger/ledger.pg.spec.ts'])
const SKIP_DIRS = new Set(['node_modules', '.svelte-kit', 'build', 'dist', 'drizzle'])
const EXTENSIONS = /\.(ts|js|mjs|cjs|svelte|sql)$/

const FORBIDDEN = [
  /UPDATE\s+"?ledger_events"?\b/i,
  /DELETE\s+FROM\s+"?ledger_events"?\b/i,
  /TRUNCATE\s+(TABLE\s+)?"?ledger_events"?\b/i,
  /\.update\(\s*ledgerEvents\b/,
  /\.delete\(\s*ledgerEvents\b/,
]

function* files(dir: string): Generator<string> {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else if (EXTENSIONS.test(name)) yield path
  }
}

describe('ledger_events is append-only in code', () => {
  it('no source file updates, deletes or truncates ledger events', () => {
    const hits: string[] = []
    for (const top of SCANNED) {
      for (const path of files(join(root, top))) {
        const rel = relative(root, path).split('\\').join('/')
        if (EXCLUDED.has(rel)) continue
        const text = readFileSync(path, 'utf8')
        for (const pattern of FORBIDDEN) {
          if (pattern.test(text)) hits.push(`${rel}: ${pattern}`)
        }
      }
    }
    expect(hits).toEqual([])
  })
})
