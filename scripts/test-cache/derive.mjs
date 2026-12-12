// Test cache, pure part (scripts/test-cache/README.md): turns changes that used to re-run every
// test into the code they actually reach. Data in, data out; git lives in lib.mjs.
//
//   - messages/<locale>.json: the keys whose text changed → the files (and lines) naming them.
//     Paraglide compiles every message into one module every page loads, so the file itself says
//     nothing about who is affected; the keys do.
//   - drizzle/<new>.sql: a new migration that only adds (new tables and their indexes/constraints,
//     nullable or defaulted columns, enum values, comments) changes nothing existing code or rows
//     see; the code that uses what it adds changed too and is selected on its own.
//   - drizzle/meta/_journal.json: a pure append of such migrations.
// Anything this cannot tell stays a global trigger (core.mjs) — never a guess.
import { splitStatements } from '../check-migrations.mjs'
import { changedPins, isVersionBump, MODULES_LOCK } from './core.mjs'

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/**
 * @param {string | null} before the JSON at the base (null: absent)
 * @param {string | null} after the JSON now (null: absent)
 * @returns {{ keys: string[] } | { global: string }}
 */
export function changedMessageKeys(before, after) {
  /** @param {string | null} text */
  const parse = (text) => {
    if (text == null) return {}
    const json = JSON.parse(text)
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('not an object')
    return json
  }
  let a
  let b
  try {
    a = parse(before)
    b = parse(after)
  } catch (err) {
    return { global: `cannot read the message file (${err instanceof Error ? err.message : String(err)})` }
  }
  if (before != null && after != null && a.$schema !== b.$schema) return { global: 'the message format ($schema) changed' }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  keys.delete('$schema')
  const out = []
  for (const k of keys) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue
    if (!IDENT.test(k)) return { global: `message key ${JSON.stringify(k)} is not an identifier (read as m[…], not followed)` }
    out.push(k)
  }
  return { keys: out.sort() }
}

/**
 * Files that import the Paraglide messages and name one of `keys` as a whole word, with the
 * 1-based lines. (`m.key(…)` / `msg.key(…)`; this repo never indexes the messages object.)
 * @param {string[]} keys
 * @param {{ file: string, text: string }[]} sources
 * @returns {Record<string, number[]>}
 */
export function messageKeyUsers(keys, sources) {
  if (keys.length === 0) return {}
  const re = new RegExp(`(?<![A-Za-z0-9_$])(?:${keys.join('|')})(?![A-Za-z0-9_$])`)
  /** @type {Record<string, number[]>} */
  const out = {}
  for (const { file, text } of sources) {
    if (!text.includes('paraglide/messages')) continue
    const lines = []
    text.split('\n').forEach((l, i) => {
      if (re.test(l)) lines.push(i + 1)
    })
    if (lines.length > 0) out[file] = lines
  }
  return out
}

/** @param {any} t */
const kw = (t) => (t && t.type === 'word' ? t.value.toUpperCase() : null)
/** @param {any} t */
const isName = (t) => t && (t.type === 'word' || t.type === 'qident')
/** @param {any[]} t @param {number} i */
function readName(t, i) {
  if (!isName(t[i])) return { name: null, next: i }
  const parts = [t[i].value]
  let j = i + 1
  while (t[j]?.type === 'punct' && t[j].value === '.' && isName(t[j + 1])) {
    parts.push(t[j + 1].value)
    j += 2
  }
  if (parts.length > 1 && parts[0] === 'public') parts.shift()
  return { name: parts.join('.'), next: j }
}
/** @param {any[]} t @param {number} i @param {...string} words */
function skip(t, i, ...words) {
  let j = i
  for (const w of words) {
    if (kw(t[j]) !== w) return i
    j++
  }
  return j
}
/** Splits at depth-0 commas. @param {any[]} tokens */
function splitCommas(tokens) {
  const parts = []
  let cur = []
  let depth = 0
  for (const t of tokens) {
    if (t.type === 'punct' && t.value === '(') depth++
    if (t.type === 'punct' && t.value === ')') depth--
    if (depth === 0 && t.type === 'punct' && t.value === ',') {
      parts.push(cur)
      cur = []
      continue
    }
    cur.push(t)
  }
  if (cur.length > 0) parts.push(cur)
  return parts
}
/** Names inside the first (…) from i on. @param {any[]} t @param {number} i */
function parenNames(t, i) {
  const open = t.findIndex((x, k) => k >= i && x.type === 'punct' && x.value === '(')
  if (open === -1) return []
  const names = []
  for (let k = open + 1; k < t.length && !(t[k].type === 'punct' && t[k].value === ')'); k++) if (isName(t[k])) names.push(t[k].value)
  return names
}

/**
 * Null when the migration only adds things no existing code or row can observe; otherwise why not.
 * @param {string} sql
 * @returns {string | null}
 */
export function additiveMigration(sql) {
  let statements
  try {
    statements = splitStatements(sql)
  } catch (err) {
    return `cannot parse it (${err instanceof Error ? err.message : String(err)})`
  }
  const newTables = new Set()
  /** table → columns added by this file */
  const newColumns = new Map()
  for (const { tokens: t, text, line } of statements) {
    const why = statementWhy(t, newTables, newColumns)
    if (why) return `line ${line}: ${why} (${text.replace(/\s+/g, ' ').slice(0, 80)})`
  }
  return null
}

/** @param {any[]} t @param {Set<string>} newTables @param {Map<string, Set<string>>} newColumns */
function statementWhy(t, newTables, newColumns) {
  const k0 = kw(t[0])
  if (k0 === 'COMMENT' && kw(t[1]) === 'ON') return null
  if (k0 === 'CREATE') {
    if (kw(t[1]) === 'TABLE') {
      const { name } = readName(t, skip(t, 2, 'IF', 'NOT', 'EXISTS'))
      if (!name) return 'a CREATE TABLE it cannot read'
      newTables.add(name)
      return null
    }
    if (kw(t[1]) === 'TYPE') return null // a new type: nothing existing uses it
    const unique = kw(t[1]) === 'UNIQUE'
    let i = unique ? 2 : 1
    if (kw(t[i]) === 'INDEX') {
      i = skip(t, i + 1, 'CONCURRENTLY')
      i = skip(t, i, 'IF', 'NOT', 'EXISTS')
      if (kw(t[i]) !== 'ON') i = readName(t, i).next
      if (kw(t[i]) !== 'ON') return 'an index it cannot read'
      const { name } = readName(t, skip(t, i + 1, 'ONLY'))
      if (!name) return 'an index it cannot read'
      if (unique && !newTables.has(name)) return 'a unique index on an existing table (existing inserts can fail)'
      return null
    }
    return `creates something existing code can observe (${kw(t[1]) ?? '?'})`
  }
  if (k0 === 'ALTER' && kw(t[1]) === 'TYPE') {
    const { next } = readName(t, 2)
    return kw(t[next]) === 'ADD' && kw(t[next + 1]) === 'VALUE' ? null : 'alters a type'
  }
  if (k0 === 'ALTER' && kw(t[1]) === 'TABLE') {
    const { name, next } = readName(t, skip(t, skip(t, 2, 'IF', 'EXISTS'), 'ONLY'))
    if (!name) return 'an ALTER TABLE it cannot read'
    if (newTables.has(name)) return null
    for (const action of splitCommas(t.slice(next))) {
      if (kw(action[0]) !== 'ADD') return 'alters an existing table beyond adding a column'
      if (kw(action[1]) === 'CONSTRAINT') {
        const c = skip(action, readName(action, 2).next, 'FOREIGN', 'KEY')
        const added = newColumns.get(name)
        const cols = c === readName(action, 2).next ? [] : parenNames(action, c)
        if (cols.length === 0 || !cols.every((col) => added?.has(col))) return 'a constraint on existing columns of an existing table'
        continue
      }
      if (['PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN', 'EXCLUDE'].includes(kw(action[1]) ?? '')) return 'a constraint on an existing table'
      let j = skip(action, 1, 'COLUMN')
      j = skip(action, j, 'IF', 'NOT', 'EXISTS')
      const col = readName(action, j)
      if (!col.name) return 'an ADD COLUMN it cannot read'
      const def = action.slice(col.next).map(kw)
      const has = (...w) => def.some((_, x) => w.every((v, y) => def[x + y] === v))
      if (has('PRIMARY', 'KEY')) return 'adds a primary key column to an existing table'
      if (has('NOT', 'NULL') && !def.includes('DEFAULT') && !def.includes('GENERATED')) return 'adds a NOT NULL column without a default'
      if (!newColumns.has(name)) newColumns.set(name, new Set())
      newColumns.get(name)?.add(col.name)
    }
    return null
  }
  return `${k0 ?? 'a statement'} can change existing rows or behaviour`
}

/**
 * The migration tags appended at the end of the journal, or null when the change is anything
 * else (an edit, a removal, a reorder, another format).
 * @param {string | null} before
 * @param {string | null} after
 * @returns {string[] | null}
 */
export function journalAppended(before, after) {
  if (before == null || after == null) return null
  let a
  let b
  try {
    a = JSON.parse(before)
    b = JSON.parse(after)
  } catch {
    return null
  }
  if (!Array.isArray(a?.entries) || !Array.isArray(b?.entries)) return null
  const { entries: ea, ...ra } = a
  const { entries: eb, ...rb } = b
  if (JSON.stringify(ra) !== JSON.stringify(rb) || eb.length <= ea.length) return null
  for (let i = 0; i < ea.length; i++) if (JSON.stringify(ea[i]) !== JSON.stringify(eb[i])) return null
  const tags = eb.slice(ea.length).map((e) => e?.tag)
  return tags.every((x) => typeof x === 'string') ? tags : null
}

/**
 * Whether the journal changed only by appending `added` tags and replacing the entries of
 * `removed` tags (a renumbered rename: its idx/tag/when move). Every other entry and the
 * journal's own fields must be identical.
 * @param {string | null} before
 * @param {string | null} after
 * @param {Set<string>} added
 * @param {Set<string>} removed
 */
export function journalOnly(before, after, added, removed) {
  if (before == null || after == null) return false
  let a
  let b
  try {
    a = JSON.parse(before)
    b = JSON.parse(after)
  } catch {
    return false
  }
  if (!Array.isArray(a?.entries) || !Array.isArray(b?.entries)) return false
  const { entries: ea, ...ra } = a
  const { entries: eb, ...rb } = b
  if (JSON.stringify(ra) !== JSON.stringify(rb)) return false
  const keptA = ea.filter((e) => !removed.has(e?.tag))
  if (ea.length - keptA.length !== removed.size) return false
  const keptB = eb.filter((e) => !added.has(e?.tag))
  if (eb.length - keptB.length !== added.size) return false
  return JSON.stringify(keptA) === JSON.stringify(keptB)
}

const MESSAGES = /^messages\/[^/]+\.json$/
const MIGRATION = /^drizzle\/([^/]+)\.sql$/
const JOURNAL = 'drizzle/meta/_journal.json'

/**
 * The change list selection sees: release bumps dropped, reworded messages swapped for the files
 * that name them, new additive migrations (and the journal append that lists only them) dropped.
 * What it cannot narrow stays in the list, so core.mjs globalTrigger still sees it. `global` is
 * set when a message file cannot be read. Specs that read these files from disk are selected
 * from the raw list (selectUnitExtras), not from this one.
 * @param {string[]} changed repo-relative, since the base
 * @param {{ before: (f: string) => string | null, now: (f: string) => string | null, sources: () => { file: string, text: string }[] }} io
 * `modules`: the pinned modules whose bundle a modules.lock.json change replaced (core.mjs changedPins).
 * @returns {{ changed: string[], global: string | null, notes: string[], messageLines: Record<string, number[]>, modules: string[] }}
 */
export function resolveChanges(changed, io) {
  const out = new Set(changed)
  const notes = []
  // A release bump: package.json / package-lock.json differ only in the root version.
  for (const f of ['package.json', 'package-lock.json']) {
    if (out.has(f) && isVersionBump(f, io.before(f), io.now(f))) {
      out.delete(f)
      notes.push(`${f}: only the release version moved`)
    }
  }
  /** @type {Set<string>} */
  const keys = new Set()
  for (const f of changed.filter((c) => MESSAGES.test(c))) {
    const r = changedMessageKeys(io.before(f), io.now(f))
    if ('global' in r) return { changed: [...out].sort(), global: `${f}: ${r.global}`, notes, messageLines: {}, modules: [] }
    for (const k of r.keys) keys.add(k)
    out.delete(f)
  }
  /** @type {Record<string, number[]>} */
  let messageLines = {}
  if (keys.size > 0) {
    messageLines = messageKeyUsers([...keys], io.sources())
    for (const f of Object.keys(messageLines)) out.add(f)
    notes.push(`${keys.size} message key(s) changed → ${Object.keys(messageLines).length} file(s) name them`)
  }
  const migrations = changed.map((f) => ({ f, m: MIGRATION.exec(f) })).filter((x) => x.m)
  const content = new Map(migrations.map(({ f }) => [f, { before: io.before(f), now: io.now(f) }]))
  // A rename: a migration gone from its path whose byte-identical content appeared at a new path.
  /** @type {Map<string, string>} new path → old path */
  const renamedFrom = new Map()
  for (const { f } of migrations) {
    const c = content.get(f)
    if (c?.before == null || c.now != null) continue
    const to = migrations.find(({ f: g }) => !renamedFrom.has(g) && content.get(g)?.before == null && content.get(g)?.now === c.before)
    if (to) renamedFrom.set(to.f, f)
  }
  const additive = new Set()
  /** @type {Set<string>} journal tags of the old paths of additive renames */
  const renamedAway = new Set()
  for (const { f, m } of migrations) {
    const c = content.get(f)
    if (c?.before != null || c?.now == null) continue // edited or removed: global (a rename's old path is dropped below)
    const why = additiveMigration(c.now)
    if (why) {
      notes.push(`${f}: not additive (${why})`)
      continue
    }
    additive.add(m?.[1])
    out.delete(f)
    const from = renamedFrom.get(f)
    if (from) {
      out.delete(from)
      renamedAway.add(MIGRATION.exec(from)?.[1])
      notes.push(`${from}: renamed to ${f}, content identical; additive (new tables/columns only)`)
    } else notes.push(`${f}: additive (new tables/columns only)`)
  }
  if (out.has(JOURNAL) && journalOnly(io.before(JOURNAL), io.now(JOURNAL), additive, renamedAway)) out.delete(JOURNAL)
  /** @type {string[]} */
  let modules = []
  if (out.has(MODULES_LOCK)) {
    const pins = changedPins(io.before(MODULES_LOCK), io.now(MODULES_LOCK))
    if ('global' in pins) return { changed: [...out].sort(), global: pins.global, notes, messageLines, modules: [] }
    modules = pins.modules
    if (modules.length > 0) notes.push(`${MODULES_LOCK}: new pinned bundle(s) for ${modules.join(', ')}`)
  }
  return { changed: [...out].sort(), global: null, notes, messageLines, modules }
}

/**
 * The module specifiers a JS/TS file imports (static, re-export, side-effect, dynamic with a
 * literal). Used for the test side of e2e files: the Playwright process's own imports, which
 * the dev server's record cannot see.
 * @param {string} text
 * @returns {string[]}
 */
export function importSpecifiers(text) {
  const out = []
  const re = /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const m of text.matchAll(re)) out.push(m[1] ?? m[2])
  return out
}
