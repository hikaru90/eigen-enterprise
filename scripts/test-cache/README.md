# Test cache: only what a change can affect

Owner, 2026-11-26: "only things that are changed get retested… we need a cache."
Owner, 2026-12-01: "we need to test yes, but we need to speed up and also, test smarter not more."

The push and release gates do not run every test every time. Each suite remembers what it last
passed on (a clean tree, nothing uncommitted) and runs only the tests that the changes since
then can reach. The record lives beside the gate stamps, in `<git common dir>/ee-gate/test-cache/`,
shared by every worktree.

| Suite | Runs | How it knows what a test depends on |
|---|---|---|
| unit (`ci › test:unit`) | `vitest.mjs unit` | Vitest's import graph (`vitest list --changed <base>`), plus the files each spec **reads, lists or runs** (recorded by `vitest-record.ts` on every gate run: `fs` reads, directory listings, `child_process` calls) |
| components (`ci › test:components`) | `vitest.mjs components` | Vitest's import graph |
| browser e2e (release gate) | `e2e.mjs` | Recorded per e2e file on every gate run: the server code that **executed** (V8 coverage of the dev server, `vite-e2e-deps.mjs`) and the modules the browser **requested**, plus the dev server's import graph, plus what the test process itself imports (helpers, `$lib` fixtures) |

## unit and components: every spec file against the commit it last passed on

Each spec file keeps its own last green commit (`<suite>.json`:
`{ version: 2, files: { "<spec>": "<commit>" }, deps }`, `deps` = what each unit spec reads,
lists or runs). `vitest.mjs` lists the suite's spec files (`vitest list --filesOnly`), groups
them by their commit and, per distinct commit, resolves the changes since it: a global trigger
runs the specs standing on that commit (not the suite); otherwise `vitest list --changed
<commit>` (one call per distinct commit, a few seconds each) and the unit extras select, and
only the specs standing on that commit count. A spec never recorded, or standing on a commit
that is gone, runs. `EE_GATE_FULL=1` runs all.

After a run, green **or red**, on a clean tree with HEAD unmoved: every spec file that passed
(the reporter `vitest-results.mjs`, added next to the reporters the gate asks for, writes each
file's outcome) and every spec no change reached stand on HEAD; failed ones keep their commit.
So a global trigger costs one full run, and a red run re-runs only what failed plus what the fix
touches. The old single-base record (`{ base, deps }`) is read as every spec file on that base.

## Content manifests (unit, components and e2e, `manifest.mjs`)

A second, independent proof that a spec file need not run: a selected spec file is skipped when
one of its last 8 **passing manifests** matches the content now. Either proof suffices; the
commit-based selection above is never weakened. It works across branches, worktrees, merges,
renumbers and dirty trees, because it never looks at commits. It also applies when a global
trigger selected everything (a trigger that is part of the manifest just does not match).
`EE_GATE_FULL=1` runs everything. The log says `manifest match: N of M selected spec file(s)
skipped` and why the others did not match (`no manifest`, `files changed`, `toolchain changed`,
`messages changed`, `schema changed`). Matched files also stand on HEAD in the commit record
(clean tree only, as before).

A manifest is every input of the spec file with its content hash:

- **closure**: unit, the modules Vitest's module runner evaluated for that file (the worker's
  `evaluatedModules`, reset between files; runtime dynamic imports included) plus repo files
  loaded with `require`, written by `vitest-record.ts`; components, the browser Vite server's
  module graph walked from the spec over `importedModules` (static and literal dynamic imports,
  globs), written by `vitest-results.mjs`; plus what the spec reads and lists (`deps`, listings
  hashed by name). Hashes: the index blob hash for tracked unmodified files, `git hash-object`
  for modified, untracked and ignored ones.
- **messages**: not `src/lib/paraglide/**` (one module holds every message of a locale) but the
  text, in every locale, of the message keys the closure's files name (as `derive.mjs` finds them).
- **schema** (only when the closure reaches the database layer: a connection module under
  `src/lib/server/db/` and friends, or a Postgres driver): the sorted blob hashes of every
  `drizzle/*.sql` that is not additive; names, numbers and additive files do not count.
- **toolchain** (one hash): `package.json` / lockfile without the root version, the Vite / Svelte
  / TS / Vitest configs, `vitest.global-*`, the iframe patch, `.npmrc`, inlang settings,
  `vendor/`, the env files Vite loads in test mode (`.env`, `.env.local`, `.env.test`,
  `.env.test.local`), the Node version; components also `static/` (fetched by URL).

No manifest (selected by commits only): a unit spec that runs git or repo scripts, lists the
whole repo, or whose worker state was missing; a component spec whose graph holds a module with
a computed dynamic import or a `new URL(…, import.meta.url)` asset; any spec whose inputs changed
during the run (start and end hashes differ; for ignored files and listings, a newer mtime).
Manifests are recorded from the content at run start, on dirty trees too.

Record: `<cache dir>/manifests/<suite>/<sha256(suite, spec)[:32]>.json`, one file per spec file
(parallel sessions do not race on one file; a lost update loses one manifest, never a wrong
one): `{ version: 1, suite, spec, paths, manifests: [{ at, idx, files, keys, messages, db,
schema, toolchain }] }`, newest first, `idx` into `paths`. `manifests/additive.json` caches
whether a migration blob is additive.

Limits: a repo file a spec loads through Node's own `import()` from a package (outside Vitest's
runner), a worker thread's modules, files under `build/`, `dist/`, `.svelte-kit/` a spec reads
(the recorder ignores those, like the commit rule), and environment variables are not inputs.

### Content manifests for e2e (`e2e.mjs`)

The browser e2e run has the same second proof: after selection (also when a global trigger
selected every file), a selected e2e file is skipped when one of its last 8 passing manifests
matches the content now. `EE_GATE_FULL=1` skips matching but still records. The log (and
`--dry-run`) says `manifest match: N of M selected file(s) skipped (still run: …)`. A matched
file keeps its commit record as it is, like an unselected one: its recorded deps belong to its
own commit, so it is not moved to HEAD (the next run selects it again and the manifest skips it
again).

An e2e file's manifest (suite `e2e`, same record format and storage):

- **closure**: the file itself; every repo file its tests ran in the recording run (`raw-*.jsonl`
  takes of that file: server V8 coverage, modules the browser requested, files with browser line
  coverage); what its test process imports (`e2eTestDeps`); the startup set (`startup.json`
  `files`: every e2e file depends on server start); every runtime file coverage cannot see
  (non-code files under `src/` or `modules/`, as the commit rule's "blind" files); the
  discovery listings (`find:<key>`, `E2E_DISCOVERY` in `manifest.mjs`): only what the app finds
  by listing, from the snapshot's file list: SvelteKit route files (`+*` under `src/routes` with
  their directory path) and `src/params/`, the matches of runtime `import.meta.glob` patterns
  (brand corpus, brand taxonomy), `modules/*/{release.json,official.ts}` (official module ids),
  the `src/lib/office` files Vite's prebundle list walks, and the hello fixture `modules-dist` is
  built from. A new component, helper or spec changes none of them. Each entry names the code
  it mirrors (file:line); a new `import.meta.glob` or repo `readdir` in runtime code needs an
  entry there. A listing that differs between run start and end records no manifest.
- **messages**: as above, the keys the closure's files name.
- **schema**: always (every e2e file runs against the migrated database).
- **toolchain**: `package.json` / lockfile without the root version, Vite / Svelte / TS config,
  `.npmrc`, inlang settings, `vendor/`, the Node version, plus the e2e global triggers
  (`E2E_EVERYWHERE` in `core.mjs`: Playwright config, harness and data fixtures, mocks, the
  e2e / migrate / ensure scripts, `static/`, `src/app.html`, the service worker, hooks, every root
  `.env*`, the gate scripts). Not `scripts/test-cache/**`: it changes what runs, not results.

No manifest: a file that did not pass, a file with no coverage take, a run without
`startup.json` or `graph.json`, and a file whose inputs changed during the run. A module that ran
without a source map (`noMap`) stays in the closure by its own content: the file is what ran, so
its hash covers it (`noMap` only blinds the line-level selection).

The closure also holds what its files import, onward through files whose own code never ran
(barrels, constants: `importClosure` in core.mjs, the mirror of `expandChanged`). The e2e server is
shared by every test, so a module body runs once, during whichever test loads it first; a later
test that only reads its module-level values (a constant, a schema, a registry) never shows it in
its coverage. Without the run's import graph (`graph.json`) no file gets a manifest. Recorded from the content at run start, dirty trees too.

## e2e: every file against the commit it last passed on

Each e2e file keeps its own last green commit. A run records every file that passed, even
when others failed. So a release gate that fails one file after ten minutes re-runs that file
(and whatever the fix touches), not the suite. `node scripts/test-cache/e2e.mjs --dry-run`
prints what it would run and why, without running anything. It never starts more harness
stacks (Playwright workers, `E2E_WORKERS`) than there are files to run.

What always runs every e2e file: the toolchain (`package.json` / lockfile beyond a release bump,
Vite/Svelte/TS config), non-additive migrations, the Playwright config and harness, mocks,
`static/`, `src/app.html`, the hooks (`src/hooks*.ts`), `.env*`, the gate scripts (`push.sh`,
`ci-gate.sh`, `ci-local.sh`, `gate-step.sh`, `gate-cache.mjs`, `tag-gate.sh`, `release.sh`,
`e2e.sh`, this directory), code that ran only at server start, and a changed non-code file under
`src/` or `modules/` (SQL, JSON or templates read from disk) that no recorded run touched:
coverage cannot see it, so nothing says which tests rely on it. A file never recorded runs.

A selected file the Playwright report does not list (every test filtered out, like the
`@release` smoke) counts as passed only when the run exited 0 and the report is not
`interrupted`; a run stopped early never reached it, so it keeps its last green commit.

## Changes narrowed to the code they reach (`derive.mjs`)

These used to re-run everything; now they count as the code they actually reach:

- **Messages** (`messages/<locale>.json`): Paraglide compiles all messages into one module every
  page loads, so the file says nothing. The keys whose text changed do: selection sees the files
  that name those keys (`m.key(…)`) as changed. A file it cannot read, a changed `$schema` or a
  key that is not an identifier stays global.
- **New additive migrations** (`drizzle/NNNN_*.sql` new since the base): new tables with their
  indexes and constraints, nullable or defaulted columns, enum values, new types and comments
  change nothing existing code or rows see. The code that uses them changed too and is selected
  on its own. `drizzle/meta/_journal.json` counts as nothing when it only appends such files.
  Anything else (data changes, functions, triggers, policies, unique indexes or constraints on
  existing tables, an edited migration, DO blocks) stays global.
- **Renumbered migrations** (a merge moves `drizzle/0255_x.sql` to `drizzle/0262_x.sql`): a
  migration gone from its path whose byte-identical content appears at a new path is a rename,
  judged as the new file: additive counts as nothing (old path included), anything else stays
  global. The journal counts as nothing when, besides appending additive files, it only replaces
  the entries of such renames (idx/tag/when); any other journal edit stays global.
- **A release bump**: `package.json` / `package-lock.json` that differ only in the root version
  (the `[release] vX.Y.Z` commit). Vitest's own `--changed` would still run every spec for a
  `package.json` change (its default `forceRerunTriggers`), so `vitest.mjs` hands Vitest the
  resolved list through `vcs-provider.mjs`.
- **e2e helpers** (`src/routes/e2e/*.ts` other than the harness): a file runs when its test
  process imports a changed one (`e2eTestDeps` in `lib.mjs`).
- **Startup code that also runs inside tests**: selected by the tests whose record shows it.
- **A module pin** (`modules.lock.json`, owner 2026-12-12: a module release must never mean a weaker
  gate). Official modules come from their own repos as downloaded bundles in
  `modules-dist/<id>/<version>/`, which git never sees, so the lock is the only change a module
  release makes in the core. `changedPins` names the modules with a new version or sha256 (or added
  or removed), and e2e runs every file whose record executed that module's bundle (any version). A
  changed module that no recorded run executed, or a lock that is missing or does not parse at
  either end, runs every file. Before this, a pin change ran no e2e at all (v0.5.84: recap 1.2.1
  ran 0 of 51; brand-wide, memory-page, memory-roadmap and team-invite-passkey had run recap).

Specs that read these files from disk (the migration lint, the message parity checks) are
matched against the raw change list and still run.

## When everything runs anyway

- `EE_GATE_FULL=1 npm run push -- …`, no record yet, or a recorded commit that is gone (for
  unit, components and e2e: only the files that stand on that commit).
- All suites (unit and components: the spec files standing on a commit before the change): `package.json` / the lockfile (beyond a release bump), `vite.config`,
  `svelte.config`, `tsconfig`, `.npmrc`, `vendor/`, `project.inlang/settings.json`, non-additive
  `drizzle/` changes, unreadable messages, `scripts/check-migrations.mjs` (its tokenizer decides
  what is additive) and this folder.
- Vitest suites only: `vitest*.config`, `vitest.global-*`, the browser iframe patch.
- e2e only: `playwright.config`, the harness (`global-setup.ts`, `e2e-test.ts`, data fixtures
  under `src/routes/e2e/`), `scripts/mock-*`, `e2e.sh`/`tag-gate.sh`/`release.sh`, the
  migrate/ensure scripts, `static/`, `src/app.html`, the service worker, and code that ran
  **only** while the dev server started (no test's record can say who relies on it).

## How the e2e record decides

A changed file `F` re-runs an e2e file when that file's recorded run executed `F`, or
executed a file that imports `F` (a changed constant is read there; re-export barrels and
constant-only modules are followed through to whoever runs code). An e2e file with no
record (new, or not importing `test` from `./e2e-test`) always runs. A changed e2e file
runs itself.

Limits, by design of the approach: code that runs only on a timer (the once-a-minute email
tick) is attributed to whichever test was running then; a test that depends on something
no code path reaches (a file the server sends as is) is covered by the global triggers
above, not by the record.

## Line-level record (e2e)

Every journey passes the shell, the home page and the module manifests, so "it ran `F`"
selects most of the suite for a change there. The recording run therefore also notes **which
lines** ran (`coverage-lines.mjs`): V8 block coverage (`detailed: true`) of the dev server, and
Chromium block coverage of every page of every context the worker's browser opens
(`browser-coverage.ts`, over CDP so pages shared by serial tests are split per test), each
mapped back through the module's inline source map (Vite serves and evaluates every module with
one; `@jridgewell/trace-mapping` reads them). Only code inside functions counts: not the module
body, Vite's SSR wrapper, or its export getters. A Svelte component's template and instance
script run inside its component function, so they are function lines; its imports and
`<script module>` are module level.

Record (all lines 1-based, ranges `[first, last]` inclusive, sorted and merged):

- `raw-<worker>.jsonl`, one entry per take: `{ file, files, inner, lines: { "<repo file>": [[a, b], …] } }`
  (`lines`: executed inside functions, server and browser merged).
- `startup.json`: `{ files, inner, lines }`, the same for server start.
- `graph.json`: as before plus `fnLines` (per file, the lines inside any function the coverage
  saw, run or not), `importLines` (lines of import declarations, parsed from the committed file
  by TypeScript or Svelte's parser, `source-lines.mjs`) and `noMap` (files whose code ran without
  a source map, so they have no line data).
- `fn-<worker>.jsonl`: the browser's `fnLines` / `noMap`, merged into `graph.json` at the end.

A line with code of its own counts as executed when that code ran. A line without a mapping
inside a function (Svelte static attributes, the middle of a multi-line template literal,
comments, types) counts as executed when the nearest mapped line above or below it ran.

`lines.mjs` (pure) turns a change into tests: `parseZeroContextDiff` reads
`git diff -U0 --no-renames <base>`, `hunkLines` gives the old lines a hunk touches (a pure
insertion after L touches L and L+1), `classifyHunks` splits them into function lines,
module-level lines and import-only hunks (old and new lines all import declarations; the new
side needs `importLinesOf` on the file as it is now), and `testsHitByLines` selects the tests
that executed a changed function line and hands back module-level hunks, import-only hunks and
files without line data (`unmapped`) for the file-level rule.

Limits: a popup's code that ran before its CDP session attached is not recorded; a changed line
in a function no recorded test ran selects nothing (that is the point); module-level and
import-only changes are the caller's rule, not decided here.

## Reading it

`npm run gate:times` shows, under the step timings, what each suite ran and why
("12 of 1270 file(s) — 3 changed file(s) since abc"). The e2e gate also prints each
selected file with the reason ("it ran modules/email/inbox/service.ts").
