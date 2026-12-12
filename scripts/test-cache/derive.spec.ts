import { describe, expect, it } from 'vitest'
import { additiveMigration, changedMessageKeys, importSpecifiers, journalAppended, messageKeyUsers, resolveChanges } from './derive.mjs'

describe('changedMessageKeys', () => {
  const j = (o: Record<string, unknown>) => JSON.stringify({ $schema: 'https://inlang.com/schema/inlang-message-format', ...o })
  it('names the keys added, removed or reworded', () => {
    const r = changedMessageKeys(j({ a: 'A', b: 'B', c: 'C' }), j({ a: 'A', b: 'B2', d: 'D' }))
    expect(r).toEqual({ keys: ['b', 'c', 'd'] })
  })
  it('an unchanged file changes no key', () => {
    expect(changedMessageKeys(j({ a: 'A' }), j({ a: 'A' }))).toEqual({ keys: [] })
  })
  it('a file new at the base side or gone counts every key on the other side', () => {
    expect(changedMessageKeys(null, j({ a: 'A' }))).toEqual({ keys: ['a'] })
    expect(changedMessageKeys(j({ a: 'A' }), null)).toEqual({ keys: ['a'] })
  })
  it('falls back to "everything" with a reason when it cannot tell', () => {
    expect(changedMessageKeys('{', j({ a: 'A' }))).toHaveProperty('global')
    expect(changedMessageKeys(j({}), JSON.stringify({ $schema: 'other' }))).toHaveProperty('global')
    // A key that is not a JS identifier is read as m["…"], which the usage scan does not follow.
    expect(changedMessageKeys(j({}), j({ 'a-b': 'x' }))).toHaveProperty('global')
    // Variants (objects) are compared too, never ignored.
    expect(changedMessageKeys(j({ a: [{ match: { x: 1 } }] }), j({ a: [{ match: { x: 2 } }] }))).toEqual({ keys: ['a'] })
  })
})

describe('messageKeyUsers', () => {
  const sources = [
    { file: 'src/a.svelte', text: "import { m } from '$lib/paraglide/messages.js'\n<p>{m.hello_world()}</p>\n<p>{m.other()}</p>" },
    { file: 'src/b.ts', text: "import { m as msg } from '$lib/paraglide/messages.js'\nconst x = msg.hello_world({ name })" },
    { file: 'src/c.ts', text: "import { m } from '$lib/paraglide/messages.js'\nconst hello_world_2 = m.unrelated()" },
    { file: 'src/d.ts', text: "const hello_world = 1 // no paraglide import: not a user" },
  ]
  it('finds the files and lines that name a changed key, as a whole word', () => {
    expect(messageKeyUsers(['hello_world'], sources)).toEqual({ 'src/a.svelte': [2], 'src/b.ts': [2] })
  })
  it('a key nobody names has no users', () => {
    expect(messageKeyUsers(['nobody'], sources)).toEqual({})
  })
})

describe('additiveMigration', () => {
  it('new tables, their indexes and constraints, nullable or defaulted columns and enum values are additive', () => {
    const sql = `CREATE TABLE IF NOT EXISTS "release_notices" (
	"release" text PRIMARY KEY NOT NULL,
	"noticed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rn_v" ON "release_notices" ("release");
--> statement-breakpoint
CREATE UNIQUE INDEX "rn_u" ON "release_notices" ("noticed_at");
--> statement-breakpoint
ALTER TABLE "release_notices" ADD CONSTRAINT "fk" FOREIGN KEY ("release") REFERENCES "x"("id");
--> statement-breakpoint
ALTER TABLE "reminder" ADD COLUMN IF NOT EXISTS "notified_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "drive" ADD COLUMN "revision_off" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX "drive_x" ON "drive" ("revision_off");
--> statement-breakpoint
ALTER TYPE "kind" ADD VALUE IF NOT EXISTS 'call';
--> statement-breakpoint
CREATE TYPE "mood" AS ENUM ('a', 'b');
--> statement-breakpoint
COMMENT ON COLUMN "drive"."revision_off" IS 'x';`
    expect(additiveMigration(sql)).toBeNull()
  })
  it('anything that can change how existing rows or code behave is not', () => {
    const cases = [
      'UPDATE "drive" SET "x" = 1',
      'INSERT INTO "settings" ("k") VALUES (\'v\')',
      'DELETE FROM "drive"',
      'CREATE UNIQUE INDEX "u" ON "drive" ("name")', // can make existing inserts fail
      'ALTER TABLE "drive" ADD CONSTRAINT "c" CHECK ("x" > 0)',
      'ALTER TABLE "drive" ALTER COLUMN "x" SET DEFAULT 1',
      'ALTER TABLE "drive" ENABLE ROW LEVEL SECURITY',
      'CREATE POLICY "p" ON "drive" USING (true)',
      'CREATE OR REPLACE FUNCTION f() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql',
      'CREATE TRIGGER t BEFORE INSERT ON "drive" FOR EACH ROW EXECUTE FUNCTION f()',
      'DO $$ BEGIN ALTER TABLE "drive" ADD COLUMN "y" int; END $$',
      'GRANT SELECT ON "drive" TO app',
      'ALTER TABLE "drive" ADD COLUMN "z" int NOT NULL', // the contract lint's job too, but never additive
      'CREATE EXTENSION IF NOT EXISTS vector',
    ]
    for (const c of cases) expect(additiveMigration(c), c).toMatch(/./)
  })
  it('a file it cannot parse is not additive', () => {
    expect(additiveMigration('CREATE TABLE "x" ( \'unterminated')).toMatch(/./)
  })
})

describe('journalAppended', () => {
  const e = (idx: number, tag: string) => ({ idx, version: '7', when: idx, tag, breakpoints: true })
  const j = (...entries: unknown[]) => JSON.stringify({ version: '7', dialect: 'postgresql', entries })
  it('lists the tags appended at the end', () => {
    expect(journalAppended(j(e(0, 'a')), j(e(0, 'a'), e(1, 'b'), e(2, 'c')))).toEqual(['b', 'c'])
  })
  it('anything but a pure append is null', () => {
    expect(journalAppended(j(e(0, 'a'), e(1, 'b')), j(e(0, 'a')))).toBeNull()
    expect(journalAppended(j(e(0, 'a')), j(e(0, 'x'), e(1, 'b')))).toBeNull()
    expect(journalAppended(JSON.stringify({ version: '6', entries: [] }), j(e(0, 'a')))).toBeNull()
    expect(journalAppended(null, j(e(0, 'a')))).toBeNull()
    expect(journalAppended('{', j(e(0, 'a')))).toBeNull()
  })
})

describe('resolveChanges (what selection sees instead of the raw change list)', () => {
  const msgs = (o: Record<string, string>) => JSON.stringify({ $schema: 'https://inlang.com/schema/inlang-message-format', ...o })
  const journal = (...tags: string[]) => JSON.stringify({ version: '7', dialect: 'postgresql', entries: tags.map((tag, idx) => ({ idx, tag })) })
  const base: Record<string, string> = {
    'messages/en.json': msgs({ hi: 'Hi', bye: 'Bye' }),
    'drizzle/meta/_journal.json': journal('0001_a'),
    'drizzle/0001_a.sql': 'CREATE TABLE "a" ("id" text);',
    'package.json': JSON.stringify({ name: 'x', version: '1.0.0' }),
  }
  const now: Record<string, string> = {
    'messages/en.json': msgs({ hi: 'Hello', bye: 'Bye' }),
    'drizzle/meta/_journal.json': journal('0001_a', '0002_b'),
    'drizzle/0001_a.sql': 'CREATE TABLE "a" ("id" text);',
    'drizzle/0002_b.sql': 'CREATE TABLE "b" ("id" text);',
    'package.json': JSON.stringify({ name: 'x', version: '1.0.1' }),
  }
  const io = {
    before: (f: string) => base[f] ?? null,
    now: (f: string) => now[f] ?? null,
    sources: () => [{ file: 'src/hi.svelte', text: "import { m } from '$lib/paraglide/messages.js'\n{m.hi()}" }],
  }
  it('swaps reworded messages for their users, and drops additive migrations, their journal append and a release bump', () => {
    const r = resolveChanges(['messages/en.json', 'drizzle/0002_b.sql', 'drizzle/meta/_journal.json', 'package.json', 'src/x.ts'], io)
    expect(r.global).toBeNull()
    expect(r.changed).toEqual(['src/hi.svelte', 'src/x.ts'])
    expect(r.messageLines).toEqual({ 'src/hi.svelte': [2] })
    expect(r.notes.join('\n')).toMatch(/1 message key/)
    expect(r.notes.join('\n')).toMatch(/0002_b.*additive/)
  })
  it('keeps what it cannot narrow, so the global trigger still sees it', () => {
    const edited = { ...io, now: (f: string) => (f === 'drizzle/0001_a.sql' ? 'CREATE TABLE "a" ("id" text, "n" int);' : io.now(f)) }
    // An edited (not new) migration, and a journal change that is not a pure append of additive ones.
    const r = resolveChanges(['drizzle/0001_a.sql', 'drizzle/meta/_journal.json'], edited)
    expect(r.changed).toEqual(['drizzle/0001_a.sql', 'drizzle/meta/_journal.json'])
    const destructive = { ...io, now: (f: string) => (f === 'drizzle/0002_b.sql' ? 'UPDATE "a" SET "id" = 1;' : io.now(f)) }
    expect(resolveChanges(['drizzle/0002_b.sql', 'drizzle/meta/_journal.json'], destructive).changed).toEqual(['drizzle/0002_b.sql', 'drizzle/meta/_journal.json'])
  })
  describe('renumbered migrations (merged branches move NNNN, content identical)', () => {
    const ent = (idx: number, tag: string, when = idx) => ({ idx, version: '7', when, tag, breakpoints: true })
    const jn = (...entries: unknown[]) => JSON.stringify({ version: '7', dialect: 'postgresql', entries })
    const add = 'CREATE TABLE "c" ("id" text);'
    const mk = (beforeFiles: Record<string, string>, nowFiles: Record<string, string>) => ({
      before: (f: string) => beforeFiles[f] ?? null,
      now: (f: string) => nowFiles[f] ?? null,
      sources: () => [],
    })
    const b0 = { 'drizzle/0001_a.sql': 'CREATE TABLE "a" ("id" text);', 'drizzle/0002_c.sql': add }
    const bj = jn(ent(0, '0001_a'), ent(1, '0002_c', 50))
    // main brought 0002_b; the branch's 0002_c moved to 0003_c
    const n0 = { 'drizzle/0001_a.sql': b0['drizzle/0001_a.sql'], 'drizzle/0002_b.sql': 'CREATE TABLE "b" ("id" text);', 'drizzle/0003_c.sql': add }
    const nj = jn(ent(0, '0001_a'), ent(1, '0002_b', 40), ent(2, '0003_c', 60))
    const files = ['drizzle/0002_b.sql', 'drizzle/0002_c.sql', 'drizzle/0003_c.sql', 'drizzle/meta/_journal.json']
    it('a renamed additive migration and its renumbered journal entry count as nothing', () => {
      const r = resolveChanges(files, mk({ ...b0, 'drizzle/meta/_journal.json': bj }, { ...n0, 'drizzle/meta/_journal.json': nj }))
      expect(r.changed).toEqual([])
      expect(r.notes.join('\n')).toMatch(/0002_c\.sql.*renamed.*0003_c\.sql/)
    })
    it('a renamed non-additive migration stays global (both paths)', () => {
      const bad = 'UPDATE "a" SET "id" = 1;'
      const r = resolveChanges(files, mk({ ...b0, 'drizzle/0002_c.sql': bad, 'drizzle/meta/_journal.json': bj }, { ...n0, 'drizzle/0003_c.sql': bad, 'drizzle/meta/_journal.json': nj }))
      expect(r.changed).toEqual(['drizzle/0002_c.sql', 'drizzle/0003_c.sql', 'drizzle/meta/_journal.json'])
    })
    it('a rename with changed content stays global', () => {
      const r = resolveChanges(files, mk({ ...b0, 'drizzle/meta/_journal.json': bj }, { ...n0, 'drizzle/0003_c.sql': 'CREATE TABLE "c" ("id" int);', 'drizzle/meta/_journal.json': nj }))
      expect(r.changed).toContain('drizzle/0002_c.sql')
      expect(r.changed).toContain('drizzle/meta/_journal.json')
    })
    it('a journal with any other edit besides the renumbering stays global', () => {
      const other = jn(ent(0, '0001_a', 99), ent(1, '0002_b', 40), ent(2, '0003_c', 60))
      const r = resolveChanges(files, mk({ ...b0, 'drizzle/meta/_journal.json': bj }, { ...n0, 'drizzle/meta/_journal.json': other }))
      expect(r.changed).toEqual(['drizzle/meta/_journal.json'])
      const meta = JSON.stringify({ version: '8', dialect: 'postgresql', entries: JSON.parse(nj).entries })
      expect(resolveChanges(files, mk({ ...b0, 'drizzle/meta/_journal.json': bj }, { ...n0, 'drizzle/meta/_journal.json': meta })).changed).toEqual(['drizzle/meta/_journal.json'])
    })
  })
  it('an unreadable message file is global, with the file named', () => {
    const broken = { ...io, now: (f: string) => (f === 'messages/en.json' ? '{' : io.now(f)) }
    expect(resolveChanges(['messages/en.json'], broken).global).toMatch(/^messages\/en\.json: /)
  })
  it('a changed modules.lock.json names the modules whose pinned bundle changed', () => {
    const pin = (version: string) => ({ version, repo: 'hikaru90/ee-mod-recap', sha256: 'a'.repeat(64) })
    const files: Record<string, [string | null, string | null]> = {
      'modules.lock.json': [JSON.stringify({ recap: pin('1.2.0') }), JSON.stringify({ recap: pin('1.2.1') })],
    }
    const r = resolveChanges(['modules.lock.json'], { before: (f) => files[f]?.[0] ?? null, now: (f) => files[f]?.[1] ?? null, sources: () => [] })
    expect(r.modules).toEqual(['recap'])
    expect(r.global).toBeNull()
    expect(r.notes).toContain('modules.lock.json: new pinned bundle(s) for recap')
    const broken = resolveChanges(['modules.lock.json'], { before: () => null, now: () => '{}', sources: () => [] })
    expect(broken.global).toMatch(/modules\.lock\.json/)
  })
})

describe('importSpecifiers (the test side of an e2e file)', () => {
  it('reads static, re-export, side-effect and dynamic imports', () => {
    const text = `import { test } from './e2e-test'
import type { Page } from '@playwright/test'
import {
  a,
  b,
} from '$lib/e2e/harness-credentials'
export { x } from "../../lib/office/pdf/fixtures"
import './side-effect'
const m = await import('../../../scripts/mock-github-core')`
    expect(importSpecifiers(text)).toEqual(['./e2e-test', '@playwright/test', '$lib/e2e/harness-credentials', '../../lib/office/pdf/fixtures', './side-effect', '../../../scripts/mock-github-core'])
  })
})
