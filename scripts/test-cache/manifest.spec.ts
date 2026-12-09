// Content manifests (manifest.mjs): the pure part. Not run while building (owner rule
// 2026-12-09); the release gate is the first run.
import { describe, expect, it } from 'vitest'
import {
  ABSENT,
  KEEP,
  addManifest,
  buildManifest,
  digestPairs,
  diskReadRuntime,
  E2E_DISCOVERY,
  E2E_LISTINGS,
  discovered,
  e2eClosure,
  e2eGap,
  inToolchain,
  graphGap,
  matchManifest,
  messageKeysNamed,
  messagesDigest,
  normalizeModuleId,
  reachesDb,
  recordName,
  schemaKey,
  unitGap,
  withoutRootVersion,
} from './manifest.mjs'

const base = { keys: [], messagesDigest: 'm', db: false, schema: null, toolchain: 't' }
const hashes: Record<string, string> = { 'src/a.ts': 'h1', 'src/b.ts': 'h2' }
const now = (over: Partial<{ h: Record<string, string>; toolchain: string; schema: string; messages: string }> = {}) => ({
  hashOf: (e: string) => (over.h ?? hashes)[e] ?? ABSENT,
  toolchain: over.toolchain ?? 't',
  schema: () => over.schema ?? 's',
  messages: () => over.messages ?? 'm',
})
function record(at = '1', h = hashes, extra: Partial<typeof base> = {}) {
  const b = buildManifest({ entries: Object.keys(h), hashOf: (e) => h[e], ...base, ...extra, at })
  return addManifest(null, { suite: 'unit', spec: 'src/a.spec.ts', entries: b.entries, manifest: b.manifest })
}

describe('matchManifest', () => {
  it('matches when every input hashes the same', () => {
    const r = matchManifest(record(), now())
    expect('match' in r && r.match.at).toBe('1')
  })
  it('does not match when a closure file changed', () => {
    expect(matchManifest(record(), now({ h: { ...hashes, 'src/b.ts': 'x' } }))).toEqual({ why: 'files changed' })
  })
  it('does not match when a closure file is gone', () => {
    expect(matchManifest(record(), now({ h: { 'src/a.ts': 'h1' } }))).toEqual({ why: 'files changed' })
  })
  it('ignores files outside the closure', () => {
    expect('match' in matchManifest(record(), now({ h: { ...hashes, 'src/c.ts': 'z' } }))).toBe(true)
  })
  it('does not match when the toolchain or the named messages changed', () => {
    expect(matchManifest(record(), now({ toolchain: 'u' }))).toEqual({ why: 'toolchain changed' })
    expect(matchManifest(record(), now({ messages: 'n' }))).toEqual({ why: 'messages changed' })
  })
  it('checks the schema key only for specs that reach the database', () => {
    expect('match' in matchManifest(record(), now({ schema: 'other' }))).toBe(true)
    const db = record('1', hashes, { db: true, schema: 's' })
    expect('match' in matchManifest(db, now({ schema: 's' }))).toBe(true)
    expect(matchManifest(db, now({ schema: 'other' }))).toEqual({ why: 'schema changed' })
  })
  it('matches any kept manifest, not only the newest', () => {
    let r = record('1')
    const b = buildManifest({ entries: ['src/a.ts'], hashOf: () => 'new', ...base, at: '2' })
    r = addManifest(r, { suite: 'unit', spec: 'src/a.spec.ts', entries: b.entries, manifest: b.manifest })
    const m = matchManifest(r, now())
    expect('match' in m && m.match.at).toBe('1')
  })
  it('says so when there is none', () => {
    expect(matchManifest({ version: 1, suite: 'unit', spec: 'x', paths: [], manifests: [] }, now())).toEqual({ why: 'no manifest' })
  })
})

describe('addManifest', () => {
  it(`keeps the newest ${KEEP} and drops an identical older one`, () => {
    let r = null as ReturnType<typeof addManifest> | null
    for (let i = 0; i < KEEP + 3; i++) {
      const b = buildManifest({ entries: ['src/a.ts'], hashOf: () => `h${i}`, ...base, at: String(i) })
      r = addManifest(r, { suite: 'unit', spec: 's', entries: b.entries, manifest: b.manifest })
    }
    expect(r?.manifests.map((m) => m.at)).toEqual(['10', '9', '8', '7', '6', '5', '4', '3'])
    const again = buildManifest({ entries: ['src/a.ts'], hashOf: () => 'h5', ...base, at: 'later' })
    r = addManifest(r, { suite: 'unit', spec: 's', entries: again.entries, manifest: again.manifest })
    expect(r.manifests.map((m) => m.at)).toEqual(['later', '10', '9', '8', '7', '6', '4', '3'])
  })
  it('rebuilds the path table from the kept manifests', () => {
    const one = buildManifest({ entries: ['a', 'b'], hashOf: () => 'x', ...base, at: '1' })
    const two = buildManifest({ entries: ['b', 'c'], hashOf: () => 'y', ...base, at: '2' })
    let r = addManifest(null, { suite: 'unit', spec: 's', entries: one.entries, manifest: one.manifest })
    r = addManifest(r, { suite: 'unit', spec: 's', entries: two.entries, manifest: two.manifest }, 1)
    expect(r.paths).toEqual(['b', 'c'])
    expect(r.manifests[0].idx.map((i) => r.paths[i])).toEqual(['b', 'c'])
  })
})

describe('inputs', () => {
  it('digests pairs regardless of order', () => {
    expect(digestPairs([['a', '1'], ['b', '2']])).toBe(digestPairs([['b', '2'], ['a', '1']]))
    expect(digestPairs([['a', '1']])).not.toBe(digestPairs([['a', '2']]))
  })
  it('schema key: additive migrations and names do not count', () => {
    const k = schemaKey([{ hash: 'x', additive: false }, { hash: 'y', additive: true }])
    expect(schemaKey([{ hash: 'y2', additive: true }, { hash: 'x', additive: false }])).toBe(k)
    expect(schemaKey([{ hash: 'x', additive: false }, { hash: 'z', additive: false }])).not.toBe(k)
  })
  it('a release bump leaves package.json and the lockfile the same', () => {
    const a = JSON.stringify({ name: 'ee', version: '1.0.0', packages: { '': { version: '1.0.0', x: 1 } } })
    const b = JSON.stringify({ name: 'ee', version: '1.0.1', packages: { '': { version: '1.0.1', x: 1 } } })
    expect(withoutRootVersion(a)).toBe(withoutRootVersion(b))
    expect(withoutRootVersion(a)).not.toBe(withoutRootVersion(b.replace('"x":1', '"x":2')))
  })
  it('message keys: only files importing the messages, whole words', () => {
    const keys = new Set(['save', 'save_all', 'other'])
    expect(messageKeysNamed("import * as m from '$lib/paraglide/messages'\nm.save_all(); m.save()", keys)).toEqual(['save', 'save_all'])
    expect(messageKeysNamed('m.save()', keys)).toEqual([])
  })
  it('messages digest: only the named keys, in every locale', () => {
    const en = { $schema: 's', save: 'Save', other: 'Other' }
    const de = { $schema: 's', save: 'Sichern', other: 'Andere' }
    const d = messagesDigest(['save'], { en, de })
    expect(messagesDigest(['save'], { en: { ...en, other: 'Changed' }, de })).toBe(d)
    expect(messagesDigest(['save'], { en, de: { ...de, save: 'Speichern' } })).not.toBe(d)
  })
  it('normalizes module ids', () => {
    const roots = ['/r']
    expect(normalizeModuleId('/r/src/a.svelte?svelte&type=style&lang.css', roots)).toEqual({ file: 'src/a.svelte' })
    expect(normalizeModuleId('file:///r/src/a.ts', roots)).toEqual({ file: 'src/a.ts' })
    expect(normalizeModuleId('/@fs/r/src/a.ts', roots)).toEqual({ file: 'src/a.ts' })
    expect(normalizeModuleId('/x/node_modules/@scope/pkg/i.js', roots)).toEqual({ pkg: '@scope/pkg' })
    expect(normalizeModuleId('\0virtual', roots)).toBeNull()
    expect(normalizeModuleId('/elsewhere/a.ts', roots)).toBeNull()
  })
  it('the database layer: connection modules or a driver', () => {
    expect(reachesDb(['src/lib/server/db/index.ts'], [])).toBe(true)
    expect(reachesDb(['src/lib/server/db/auth.schema.ts'], ['postgres'])).toBe(true)
    expect(reachesDb(['src/lib/server/db/auth.schema.ts'], ['zod'])).toBe(false)
  })
  it('graph gaps: computed dynamic imports and URL assets', () => {
    expect(graphGap("await import('./a')")).toBeNull()
    expect(graphGap('await import(`./dir/${x}.ts`)')).toBeNull()
    expect(graphGap('await import(name)')).not.toBeNull()
    expect(graphGap('await import(/* @vite-ignore */ url)')).not.toBeNull()
    expect(graphGap("new URL('./w.js', import.meta.url)")).not.toBeNull()
  })
  it('unit gaps: no closure, git or repo scripts, the whole repo listed', () => {
    expect(unitGap({ modules: ['a'] })).toBeNull()
    expect(unitGap({})).not.toBeNull()
    expect(unitGap({ modules: [], spawnRepo: true })).not.toBeNull()
    expect(unitGap({ modules: [], spawnTmp: true })).not.toBeNull()
    expect(unitGap({ modules: [], recursiveDirs: [''] })).not.toBeNull()
  })
  it('one record file per suite and spec', () => {
    expect(recordName('unit', 'a.spec.ts')).not.toBe(recordName('components', 'a.spec.ts'))
    expect(recordName('unit', 'a.spec.ts')).toMatch(/^[0-9a-f]{32}\.json$/)
  })
})

describe('e2e manifests', () => {
  const rec = { takes: 2, files: ['src/lib/a.ts'], testDeps: ['src/routes/e2e/helpers.ts'], startup: ['src/hooks.server.ts'], diskRead: ['modules/x/q.sql'] }

  it('toolchain: common entries and the e2e triggers, never the cache scripts or Vitest files', () => {
    expect(inToolchain('e2e', 'vite.config.ts')).toBe(true)
    expect(inToolchain('e2e', 'playwright.config.ts')).toBe(true)
    expect(inToolchain('e2e', 'static/logo.svg')).toBe(true)
    expect(inToolchain('e2e', 'src/hooks.server.ts')).toBe(true)
    expect(inToolchain('e2e', 'scripts/mock-gateway.mjs')).toBe(true)
    expect(inToolchain('e2e', 'vitest.config.ts')).toBe(false)
    expect(inToolchain('e2e', 'scripts/test-cache/e2e.mjs')).toBe(false)
    expect(inToolchain('unit', 'playwright.config.ts')).toBe(false)
    expect(inToolchain('unit', 'vitest.config.ts')).toBe(true)
    expect(inToolchain('components', 'static/logo.svg')).toBe(true)
  })

  it('runtime files coverage cannot see', () => {
    expect(diskReadRuntime('modules/email/templates/a.html')).toBe(true)
    expect(diskReadRuntime('src/lib/a.ts')).toBe(false)
    expect(diskReadRuntime('src/routes/e2e/data.json')).toBe(false)
    expect(diskReadRuntime('scripts/x.json')).toBe(false)
  })

  it('closure: ran + test imports + startup + disk-read files + listings, always on the schema', () => {
    const c = e2eClosure('src/routes/e2e/a.e2e.ts', rec)
    expect(c?.files).toEqual(['modules/x/q.sql', 'src/hooks.server.ts', 'src/lib/a.ts', 'src/routes/e2e/a.e2e.ts', 'src/routes/e2e/helpers.ts'])
    expect(c?.listings).toEqual(E2E_LISTINGS)
    expect(c?.db).toBe(true)
  })

  it('no manifest when the record is incomplete', () => {
    expect(e2eGap(rec)).toBeNull()
    expect(e2eGap({ ...rec, startup: null })).toBe('no startup record')
    expect(e2eGap({ ...rec, takes: 0 })).toBe('no coverage take recorded for it')
    expect(e2eClosure('x.e2e.ts', { ...rec, takes: 0 })).toBeNull()
  })

  it('a module that ran without a source map stays in the closure by its own content', () => {
    // noMap only blinds the line-level selection; the file itself is what ran, so its hash covers it.
    expect(e2eClosure('x.e2e.ts', { ...rec, files: ['modules-dist/calls/1.0.0/server.mjs'] })?.files).toContain('modules-dist/calls/1.0.0/server.mjs')
  })
})

describe('e2e discovery listings', () => {
  const files = [
    'src/routes/+layout.svelte',
    'src/routes/(nucleus)/drive/[id]/+page.server.ts',
    'src/routes/(nucleus)/drive/[id]/Helper.svelte',
    'src/routes/api/x/+server.ts',
    'src/routes/api/x/util.ts',
    'src/params/slug.ts',
    'modules/brand/corpus/index.json',
    'modules/brand/corpus/items/a.json',
    'modules/brand/corpus/items/sub/b.json',
    'modules/brand/corpus/runtime.ts',
    'modules/calls/release.json',
    'modules/calls/official.ts',
    'modules/calls/tools.ts',
    'src/lib/office/sheet/Grid.svelte',
    'src/lib/office/sheet/grid.spec.ts',
    'src/lib/office/test-utils/fake.ts',
    'src/lib/office/types.d.ts',
  ]

  it('routes: only + files, with their directory path', () => {
    expect(discovered('routes', files)).toEqual([
      'src/routes/(nucleus)/drive/[id]/+page.server.ts',
      'src/routes/+layout.svelte',
      'src/routes/api/x/+server.ts',
    ])
  })

  it('import.meta.glob mirrors: brand corpus index + items/*.json, not nested', () => {
    expect(discovered('brandCorpus', files)).toEqual(['modules/brand/corpus/index.json', 'modules/brand/corpus/items/a.json'])
  })

  it('official sources and office prebundle mirror their filters', () => {
    expect(discovered('officialSources', files)).toEqual(['modules/calls/official.ts', 'modules/calls/release.json'])
    expect(discovered('officePrebundle', files)).toEqual(['src/lib/office/sheet/Grid.svelte'])
    expect(discovered('params', files)).toEqual(['src/params/slug.ts'])
  })

  it('a new component or helper changes no discovery listing', () => {
    const more = [...files, 'src/routes/(nucleus)/drive/[id]/Other.svelte', 'modules/calls/helper.ts', 'src/lib/components/New.svelte']
    for (const k of Object.keys(E2E_DISCOVERY)) expect(discovered(k, more)).toEqual(discovered(k, files))
  })

  it('a new route file changes the routes listing', () => {
    expect(discovered('routes', [...files, 'src/routes/new/+page.svelte'])).not.toEqual(discovered('routes', files))
  })

  it('an unknown discovery fails loud', () => {
    expect(() => discovered('nope', files)).toThrow(/no e2e discovery "nope"/)
  })

  it('E2E_LISTINGS is one find: entry per discovery', () => {
    expect(E2E_LISTINGS).toEqual(Object.keys(E2E_DISCOVERY).map((k) => `find:${k}`))
    expect(E2E_LISTINGS.some((e) => e.startsWith('ls'))).toBe(false)
  })
})
